import { afterEach, describe, expect, it } from "vitest"
import request from "supertest"
import { bearer, makeApp } from "../../tests/qa/support/harness.js"
import { LlmRefusalError } from "../llm/anthropic-provider.js"
import { LlmProviderError } from "../llm/errors.js"
import type { LlmProvider, LlmResponse } from "../llm/types.js"

const base = "/api/v1/agentic/workspace"
const AGENTS = ["revenue_growth", "financial_strategy", "supply_chain_intelligence", "business_strategy", "director"] as const
// None of these is answered by the strict rules router: each needs the model.
const QUESTIONS: Record<(typeof AGENTS)[number], string> = {
  revenue_growth: "Quels clients dois-je relancer en priorité ?",
  financial_strategy: "Quels clients ont le plus de retard de paiement ?",
  supply_chain_intelligence: "Quels articles commander en priorité ?",
  business_strategy: "Quelle agence est la plus performante ?",
  director: "Fais-moi une synthèse de la situation",
}
const ask = (app: ReturnType<typeof makeApp>["app"], agent: string, message: string, as = "dev-admin", extra: Record<string, unknown> = {}) =>
  request(app).post(base + "/chat/" + agent).set(bearer(as)).send({ agency: "all", turnId: crypto.randomUUID(), message, ...extra })
const usage = async (app: ReturnType<typeof makeApp>["app"], as = "dev-admin") => (await request(app).get(base + "/usage").set(bearer(as))).body
const status = async (app: ReturnType<typeof makeApp>["app"]) => (await request(app).get(base + "/status").set(bearer("dev-admin"))).body

/** A provider whose behaviour the test changes between calls; `calls` counts what really reached it. */
function scripted(initial: () => LlmResponse) {
  const state = { calls: 0, reply: initial }
  const llm: LlmProvider = { name: "stub-provider", isConfigured: () => true, async chat() { state.calls++; return state.reply() } }
  return { llm, state }
}
const noCredit = () => { throw new LlmProviderError("insufficient_credit", "stub-provider", "STUB_CREDIT", 400) }
const answered = (): LlmResponse => ({ model: "stub-model", content: "Contrôler les pièces citées avant décision." })

const ENV = ["AGENTIC_LLM_PAUSE_SECONDS", "AGENTIC_DAILY_LLM_CALL_LIMIT"] as const
const saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]))
afterEach(() => { for (const key of ENV) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key] })

describe("chat without a model: every agent still answers, from its engines and labelled as such", () => {
  it.each(AGENTS)("%s answers when no provider is configured, at zero model call and zero ERP write", async (agent) => {
    const { app, store } = makeApp()
    const payload = { agency: "all", turnId: crypto.randomUUID(), message: QUESTIONS[agent] }
    const r = await request(app).post(base + "/chat/" + agent).set(bearer("dev-admin")).send(payload)
    expect(r.status).toBe(200)
    expect(r.headers["cache-control"]).toBe("no-store")
    expect(r.body).toMatchObject({ mode: "deterministic_fallback", modelCalls: 0, erpWrites: 0,
      llm: { answered: false, cause: "unconfigured", retryable: false, quotaCharged: false } })
    expect(r.body.budget).toBeUndefined()
    const message = r.body.message
    expect(message.model).toBe("facts-fallback-v1")
    expect(message.content).toMatch(/^Réponse factuelle calculée sans IA générative : aucun modèle conversationnel n'est configuré sur le serveur\./)
    expect(message.content).toContain("rien n'est écrit dans l'ERP")
    expect(message.content).toMatch(/\n1\. /)
    expect(message.sources.length).toBeGreaterThan(0)
    expect(message.usage).toMatchObject({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })

    // Stored as a turn of this user, replayed without recomputing, never counted as a model reply.
    const replay = await request(app).post(base + "/chat/" + agent).set(bearer("dev-admin")).send(payload)
    expect(replay.body).toMatchObject({ reused: true, message: { id: message.id } })
    const history = await request(app).get(base + "/chat/" + agent + "?agency=all").set(bearer("dev-admin"))
    expect(history.body.messages).toHaveLength(2)
    const u = await usage(app)
    expect([u.callsToday, u.failedCallsToday, u.successfulReplies, u.deterministicReplies]).toEqual([0, 0, 0, 1])

    const audit = await store.forTenant("demo-fictive").listAuditEvents("agentic_workspace", message.id)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ action: "agent.chat.factual_fallback", actorId: "usr-admin",
      metadata: { agent, agency: "all", reason: "unconfigured", providerCalled: false, modelCalls: 0, tokens: 0, erpWrites: 0 } })
    expect(String(audit[0].metadata?.rule)).toMatch(/^fallback_/)
  })

  it("keeps every access rule of the chat: authentication, role, agency, organization, payload", async () => {
    const { app } = makeApp()
    const body = { agency: "all", turnId: crypto.randomUUID(), message: QUESTIONS.financial_strategy }
    expect((await request(app).post(base + "/chat/financial_strategy").send(body)).status).toBe(401)
    expect((await ask(app, "financial_strategy", body.message, "dev-commercial-tunis")).status).toBe(403)
    expect((await ask(app, "revenue_growth", QUESTIONS.revenue_growth, "dev-accountant")).status).toBe(403)
    expect((await ask(app, "director", QUESTIONS.director, "dev-commercial-tunis")).status).toBe(403)
    expect((await ask(app, "financial_strategy", body.message, "dev-manager-sfax", { agency: "Tunis Centre" })).status).toBe(403)
    expect((await ask(app, "financial_strategy", body.message, "dev-admin-org-b")).status).toBe(403)
    expect((await ask(app, "financial_strategy", "x")).status).toBe(400)
    expect((await ask(app, "financial_strategy", body.message, "dev-admin", { retryModel: "yes" })).status).toBe(400)
    expect((await ask(app, "financial_strategy", body.message, "dev-admin", { unknown: true })).status).toBe(400)
    expect((await ask(app, "unknown_agent", body.message)).status).toBe(400)
    // The roles allowed on an agent do get its factual answer.
    expect((await ask(app, "revenue_growth", QUESTIONS.revenue_growth, "dev-commercial-tunis")).body.mode).toBe("deterministic_fallback")
    expect((await ask(app, "financial_strategy", body.message, "dev-accountant")).body.mode).toBe("deterministic_fallback")
  })

  it.each(AGENTS)("%s: the Sfax manager's answer holds Sfax figures only, and stays private to that user", async (agent) => {
    const { app } = makeApp()
    // The question names another agency: it must neither widen the scope nor be echoed.
    const r = await ask(app, agent, "Quelle est la situation à Tunis Centre et à Sousse ?", "dev-manager-sfax", { agency: "Sfax" })
    expect(r.status).toBe(200)
    expect(r.body.mode).toBe("deterministic_fallback")
    const content: string = r.body.message.content
    expect(content).toContain("périmètre : Sfax")
    for (const other of ["Tunis Centre", "Sousse", "Bizerte", "Nabeul"]) expect(content, other).not.toContain(other)
    // Same question on every agency: the manager's scope is still the only one read.
    const wide = await ask(app, agent, QUESTIONS[agent], "dev-manager-sfax")
    expect(wide.status).toBe(200)
    for (const other of ["Tunis Centre", "Sousse", "Bizerte", "Nabeul"]) expect(wide.body.message.content, other).not.toContain(other)
    // History is per user: the administrator sees none of the manager's turns.
    const adminHistory = await request(app).get(base + "/chat/" + agent + "?agency=Sfax").set(bearer("dev-admin"))
    expect(adminHistory.body.messages).toEqual([])
  })

  it("questions answered by the rules router are untouched, and the selected period is applied", async () => {
    const { app } = makeApp()
    const direct = await ask(app, "revenue_growth", "Quel est le chiffre d'affaires ?")
    expect(direct.body).toMatchObject({ mode: "deterministic", message: { model: "rules-engine-v1" } })
    expect(direct.body.llm).toBeUndefined()
    const empty = await ask(app, "financial_strategy", QUESTIONS.financial_strategy, "dev-admin", { from: "2031-01-01", to: "2031-01-31" })
    expect(empty.status).toBe(200)
    expect(empty.body.message.content).toContain("période : 2031-01-01 → 2031-01-31")
    expect(empty.body.message.content).toContain("Aucune créance exploitable")
    expect(empty.body.message.sources).toEqual([])
    expect((await ask(app, "financial_strategy", QUESTIONS.financial_strategy, "dev-admin", { from: "2031-02-01", to: "2031-01-01" })).status).toBe(400)
  })
})

describe("chat when the configured provider cannot answer", () => {
  it("a provider without credit is called once, then left alone until asked again or until it answers", async () => {
    const { llm, state } = scripted(noCredit)
    const { app, store } = makeApp({ llm })
    expect((await status(app)).llmUnavailable).toBeNull()

    const first = await ask(app, "financial_strategy", QUESTIONS.financial_strategy)
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ mode: "deterministic_fallback",
      llm: { answered: false, cause: "insufficient_credit", retryable: false, quotaCharged: false },
      budget: { callsToday: 0, failedCallsToday: 1 } })
    expect(first.body.message.content).toContain("le crédit du compte fournisseur du modèle est insuffisant")
    expect(state.calls).toBe(1)
    const audit = await store.forTenant("demo-fictive").listAuditEvents("agentic_workspace", first.body.message.id)
    expect(audit[0].metadata).toMatchObject({ reason: "insufficient_credit", providerCalled: true, modelCalls: 0 })

    // Other questions, other agents, other users: answered at once, the provider is not called
    // and the failed-call ceiling is not consumed.
    const paused = await status(app)
    expect(paused.llmUnavailable.cause).toBe("insufficient_credit")
    expect(Date.parse(paused.llmUnavailable.until)).toBeGreaterThan(Date.now())
    expect(paused.chatWithoutModel).toBe("factual_answer_zero_token")
    for (const [agent, as] of [["financial_strategy", "dev-admin"], ["director", "dev-admin"], ["revenue_growth", "dev-manager-sfax"]] as const) {
      const r = await ask(app, agent, QUESTIONS[agent], as, as === "dev-manager-sfax" ? { agency: "Sfax" } : {})
      expect(r.body).toMatchObject({ mode: "deterministic_fallback", llm: { answered: false, cause: "insufficient_credit", retryable: false } })
      expect(r.body.budget).toBeUndefined()
    }
    expect(state.calls).toBe(1)
    expect((await usage(app)).failedCallsToday).toBe(1)
    expect((await usage(app, "dev-manager-sfax")).failedCallsToday).toBe(0)

    // An explicit new attempt reaches the provider even during the pause.
    const retried = await ask(app, "financial_strategy", QUESTIONS.financial_strategy, "dev-admin", { retryModel: true })
    expect(retried.body.mode).toBe("deterministic_fallback")
    expect(state.calls).toBe(2)
    expect((await usage(app)).failedCallsToday).toBe(2)

    // Credit is back: the explicit attempt is answered by the model and the pause ends for everyone.
    state.reply = answered
    const ok = await ask(app, "financial_strategy", QUESTIONS.financial_strategy, "dev-admin", { retryModel: true })
    expect(ok.body).toMatchObject({ mode: "llm_grounded", message: { model: "stub-model" }, budget: { callsToday: 1 } })
    expect(ok.body.llm).toBeUndefined()
    expect((await status(app)).llmUnavailable).toBeNull()
    const next = await ask(app, "director", QUESTIONS.director)
    expect(next.body.mode).toBe("llm_grounded")
    expect(state.calls).toBe(4)
    const final = await usage(app)
    // Four factual answers of the administrator (one failed call, two during the pause, one failed retry).
    expect([final.callsToday, final.failedCallsToday, final.successfulReplies, final.deterministicReplies]).toEqual([2, 2, 2, 4])
  })

  it("a refused key pauses like a missing credit; the pause length is configurable and can be disabled", async () => {
    const refusedKey = () => { throw new LlmProviderError("authentication", "stub-provider", "STUB_AUTH", 401) }
    const first = scripted(refusedKey), a = makeApp({ llm: first.llm })
    expect((await ask(a.app, "director", QUESTIONS.director)).body.llm.cause).toBe("authentication")
    expect((await ask(a.app, "director", QUESTIONS.director)).body.llm.cause).toBe("authentication")
    expect(first.state.calls).toBe(1)
    expect((await status(a.app)).llmUnavailable.cause).toBe("authentication")

    process.env.AGENTIC_LLM_PAUSE_SECONDS = "0"
    const second = scripted(noCredit), b = makeApp({ llm: second.llm })
    for (let i = 0; i < 3; i++) expect((await ask(b.app, "director", QUESTIONS.director)).body.mode).toBe("deterministic_fallback")
    expect(second.state.calls).toBe(3)
    expect((await status(b.app)).llmUnavailable).toBeNull()
  })

  it("a transient failure does not pause: the next question tries the model again", async () => {
    const { llm, state } = scripted(() => { throw new LlmProviderError("timeout", "stub-provider", "STUB_TIMEOUT") })
    const { app } = makeApp({ llm })
    const first = await ask(app, "supply_chain_intelligence", QUESTIONS.supply_chain_intelligence)
    expect(first.body).toMatchObject({ mode: "deterministic_fallback", llm: { cause: "timeout", retryable: true } })
    expect(first.body.message.content).toContain("le modèle n'a pas répondu dans le délai imparti")
    expect((await status(app)).llmUnavailable).toBeNull()
    state.reply = answered
    const second = await ask(app, "supply_chain_intelligence", QUESTIONS.supply_chain_intelligence)
    expect(second.body.mode).toBe("llm_grounded")
    expect(state.calls).toBe(2)
  })

  it("a reached daily quota gives the factual answer instead of an error, without calling the provider", async () => {
    process.env.AGENTIC_DAILY_LLM_CALL_LIMIT = "1"
    const { llm, state } = scripted(answered)
    const { app } = makeApp({ llm })
    expect((await ask(app, "business_strategy", QUESTIONS.business_strategy)).body.mode).toBe("llm_grounded")
    const over = await ask(app, "business_strategy", QUESTIONS.business_strategy)
    expect(over.status).toBe(200)
    expect(over.body).toMatchObject({ mode: "deterministic_fallback", modelCalls: 0,
      llm: { answered: false, cause: "quota_exceeded", retryable: false, quotaCharged: false } })
    expect(over.body.llm.message).toContain("Quota quotidien")
    expect(over.body.message.content).toContain("le plafond quotidien d'appels au modèle est atteint")
    // Asking for the model again cannot pass the quota.
    expect((await ask(app, "business_strategy", QUESTIONS.business_strategy, "dev-admin", { retryModel: true })).body.llm.cause).toBe("quota_exceeded")
    expect(state.calls).toBe(1)
    const u = await usage(app)
    expect([u.callsToday, u.failedCallsToday, u.successfulReplies, u.deterministicReplies]).toEqual([1, 0, 1, 2])
    // Another user keeps a quota of their own.
    expect((await ask(app, "business_strategy", QUESTIONS.business_strategy, "dev-manager-sfax", { agency: "Sfax" })).body.mode).toBe("llm_grounded")
  })

  it("a refusal of the model is not replaced by a factual answer and pauses nothing", async () => {
    const { llm, state } = scripted(() => { throw new LlmRefusalError("policy", "stub-provider") })
    const { app } = makeApp({ llm })
    const refused = await ask(app, "revenue_growth", QUESTIONS.revenue_growth)
    expect(refused.status).toBe(422)
    expect(refused.body.error).toMatchObject({ code: "AGENT_LLM_UNAVAILABLE", cause: "refusal", quotaCharged: false })
    expect(refused.body.message).toBeUndefined()
    expect((await status(app)).llmUnavailable).toBeNull()
    expect((await request(app).get(base + "/chat/revenue_growth?agency=all").set(bearer("dev-admin"))).body.messages).toEqual([])
    state.reply = answered
    expect((await ask(app, "revenue_growth", QUESTIONS.revenue_growth)).body.mode).toBe("llm_grounded")
    expect(state.calls).toBe(2)
  })

  it("the built-in mock is never used as a conversation: it gets the factual answer too", async () => {
    let calls = 0
    const mock: LlmProvider = { name: "mock", isConfigured: () => true, async chat() { calls++; return { model: "mock", content: "réponse simulée" } } }
    const { app } = makeApp({ llm: mock })
    const r = await ask(app, "director", QUESTIONS.director)
    expect(r.body).toMatchObject({ mode: "deterministic_fallback", llm: { cause: "unconfigured" }, message: { model: "facts-fallback-v1" } })
    expect(r.body.message.content).not.toContain("réponse simulée")
    expect(calls).toBe(0)
    expect((await status(app)).llmConfigured).toBe(false)
  })
})
