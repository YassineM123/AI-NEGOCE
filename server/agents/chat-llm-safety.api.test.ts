import { Writable } from "node:stream"
import { describe, expect, it } from "vitest"
import request from "supertest"
import { bearer, makeApp } from "../../tests/qa/support/harness.js"
import { createApp } from "../app.js"
import { TestErpAdapter } from "../erp.js"
import { DisabledOcrProvider } from "../ocr.js"
import { defaultDataset } from "../services.js"
import { LlmRefusalError } from "../llm/anthropic-provider.js"
import { LlmProviderError } from "../llm/errors.js"
import type { LlmMessage, LlmProvider, LlmResponse } from "../llm/types.js"
import { DATA_BLOCK_CLOSE, DATA_BLOCK_OPEN } from "./context-budget.js"
import { collectThirdPartyNames, foldName } from "./pseudonymize.js"
import { AgenticWorkspace, WorkspaceBudgetExceeded } from "./workspace.js"

const base = "/api/v1/agentic/workspace"
const admin = () => bearer("dev-admin")
const question = "Quels dossiers dois-je contrôler ?"

/** App with a scripted provider and a captured log stream. */
function appWith(reply: (messages: LlmMessage[]) => LlmResponse | Promise<LlmResponse>) {
  const sent: LlmMessage[][] = []
  const llm: LlmProvider = {
    name: "stub-provider", isConfigured: () => true,
    async chat(messages) { sent.push(messages); return reply(messages) },
  }
  let logs = ""
  const sink = new Writable({ write(chunk, _enc, cb) { logs += chunk.toString(); cb() } })
  const previous = process.env.LOG_LEVEL
  process.env.LOG_LEVEL = "warn"
  try {
    const { config, store } = makeApp()
    const app = createApp({ config, store, ocr: new DisabledOcrProvider(), erp: new TestErpAdapter(), llm, logDestination: sink })
    return { app, store, sent, logs: () => logs }
  } finally { process.env.LOG_LEVEL = previous }
}
const usage = async (app: ReturnType<typeof appWith>["app"]) =>
  (await request(app).get(base + "/usage").set(admin())).body

describe("AG-04 — a provider failure names its cause, is not charged to the quota, and the agent still answers from its engines", () => {
  const PROVIDER_TEXT = "raw provider text echoing sk-live-SECRET-0001 and the prompt"
  const failures: Array<{ name: string; thrown: () => unknown; cause: string; status: number; retryable: boolean; httpStatus: number | null }> = [
    { name: "timeout", thrown: () => new LlmProviderError("timeout", "stub-provider", "STUB_TIMEOUT"), cause: "timeout", status: 504, retryable: true, httpStatus: null },
    { name: "abort signal", thrown: () => new DOMException(PROVIDER_TEXT, "AbortError"), cause: "timeout", status: 504, retryable: true, httpStatus: null },
    { name: "rate limit", thrown: () => new LlmProviderError("rate_limited", "stub-provider", "STUB_RATE_LIMITED", 429), cause: "rate_limited", status: 503, retryable: true, httpStatus: 429 },
    { name: "insufficient credit", thrown: () => new LlmProviderError("insufficient_credit", "stub-provider", "STUB_CREDIT", 400), cause: "insufficient_credit", status: 503, retryable: false, httpStatus: 400 },
    { name: "refusal", thrown: () => new LlmRefusalError("policy", "stub-provider"), cause: "refusal", status: 422, retryable: false, httpStatus: null },
    { name: "provider 5xx", thrown: () => new LlmProviderError("provider_error", "stub-provider", "STUB_500", 500), cause: "provider_error", status: 502, retryable: true, httpStatus: 500 },
    { name: "unclassified error", thrown: () => new Error(PROVIDER_TEXT), cause: "other", status: 502, retryable: false, httpStatus: null },
  ]

  it.each(failures)("$name → cause in the response and in the log, quota unchanged", async (f) => {
    let fail = true
    const { app, sent, logs } = appWith(() => {
      if (fail) throw f.thrown()
      return { model: "stub-model", content: "Contrôler les pièces citées avant décision." }
    })
    const payload = { agency: "Sfax", turnId: crypto.randomUUID(), message: question }
    const failed = await request(app).post(base + "/chat/financial_strategy").set(admin()).send(payload)
    const refused = f.cause === "refusal"
    if (refused) {
      // The model declined the request itself: the error is kept, no factual answer replaces it.
      expect(failed.status).toBe(f.status)
      expect(failed.body.error).toMatchObject({
        code: "AGENT_LLM_UNAVAILABLE", cause: f.cause, retryable: f.retryable, quotaCharged: false,
        budget: { callsToday: 0, failedCallsToday: 1 },
      })
      expect(failed.body.error.message).toContain("pas décompté")
    } else {
      // The HTTP status the failure had before the factual answer existed is kept in the
      // table above; it is still the one returned when the engines cannot be read.
      expect(failed.status).toBe(200)
      expect(failed.body).toMatchObject({
        mode: "deterministic_fallback", modelCalls: 0, erpWrites: 0,
        llm: { answered: false, cause: f.cause, retryable: f.retryable, quotaCharged: false },
        budget: { callsToday: 0, failedCallsToday: 1 },
        message: { role: "assistant", model: "facts-fallback-v1" },
      })
      expect(failed.body.llm.message).toContain("pas décompté")
      expect(failed.body.message.content).toMatch(/^Réponse factuelle calculée sans IA générative : /)
      expect(failed.body.error).toBeUndefined()
    }
    expect(JSON.stringify(failed.body)).not.toContain("SECRET")
    expect(JSON.stringify(failed.body)).not.toContain("raw provider text")
    expect(sent).toHaveLength(1)

    const after = await usage(app)
    expect(after.callsToday).toBe(0)
    expect(after.organizationCallsToday).toBe(0)
    expect(after.failedCallsToday).toBe(1)
    expect(after.organizationFailedCallsToday).toBe(1)
    expect(after.successfulReplies).toBe(0)
    expect(after.deterministicReplies).toBe(refused ? 0 : 1)

    const line = logs().split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.reason === "provider_failed")
    expect(line).toMatchObject({ level: 40, reason: "provider_failed", cause: f.cause, provider: "stub-provider",
      httpStatus: f.httpStatus, retryable: f.retryable, quotaCharged: false })
    expect(logs()).not.toContain("SECRET")
    expect(logs()).not.toContain("raw provider text")

    const history = async () =>
      (await request(app).get(base + "/chat/financial_strategy?agency=Sfax").set(admin())).body.messages
    fail = false
    if (refused) {
      // Nothing was stored, and the same turn can be retried at once: it is then charged once.
      expect(await history()).toEqual([])
      const retried = await request(app).post(base + "/chat/financial_strategy").set(admin()).send(payload)
      expect(retried.status).toBe(200)
      expect(retried.body.mode).toBe("llm_grounded")
      expect(retried.body.budget.callsToday).toBe(1)
    } else {
      // The factual answer is a stored turn: replaying it costs nothing and calls nobody.
      expect((await history()).map((m: { role: string; model?: string }) => m.role + ":" + (m.model ?? "")))
        .toEqual(["user:", "assistant:facts-fallback-v1"])
      const replayed = await request(app).post(base + "/chat/financial_strategy").set(admin()).send(payload)
      expect(replayed.body).toMatchObject({ reused: true, message: { model: "facts-fallback-v1" } })
      expect(sent).toHaveLength(1)
      // Asking the model again is a new turn; it is then charged once.
      const retried = await request(app).post(base + "/chat/financial_strategy").set(admin())
        .send({ ...payload, turnId: crypto.randomUUID(), retryModel: true })
      expect(retried.status).toBe(200)
      expect(retried.body.mode).toBe("llm_grounded")
      expect(retried.body.message.model).toBe("stub-model")
      expect(retried.body.budget.callsToday).toBe(1)
      expect(sent).toHaveLength(2)
    }
    const final = await usage(app)
    expect([final.callsToday, final.failedCallsToday, final.successfulReplies]).toEqual([1, 1, 1])
  })

  it("an empty answer is a failure too", async () => {
    const { app, logs } = appWith(() => ({ model: "stub-model", content: "   " }))
    const r = await request(app).post(base + "/chat/financial_strategy").set(admin())
      .send({ agency: "Sfax", turnId: crypto.randomUUID(), message: question })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ mode: "deterministic_fallback",
      llm: { answered: false, cause: "empty_response", retryable: true, quotaCharged: false } })
    expect(r.body.message.content).toContain("le modèle a renvoyé une réponse vide")
    const after = await usage(app)
    expect([after.callsToday, after.failedCallsToday, after.successfulReplies]).toEqual([0, 1, 0])
    expect(logs()).toContain('"cause":"empty_response"')
  })

  it("the error of a failure is still returned when the engines cannot be read either", async () => {
    const broken = { ...defaultDataset(), metadata: { ...defaultDataset().metadata, asOf: "" } }
    const llm: LlmProvider = { name: "stub-provider", isConfigured: () => true,
      async chat() { throw new LlmProviderError("timeout", "stub-provider", "STUB_TIMEOUT") } }
    const { app } = makeApp({ llm, data: broken })
    const r = await request(app).post(base + "/chat/financial_strategy").set(admin())
      .send({ agency: "Sfax", turnId: crypto.randomUUID(), message: question })
    expect(r.body.message).toBeUndefined()
    expect(r.status).toBeGreaterThanOrEqual(500)
  })

  it("failed calls have their own daily ceiling, so a faulty provider cannot be hammered", async () => {
    const { store } = makeApp(), svc = new AgenticWorkspace(store)
    const actor = { id: "usr-1", role: "admin", agencies: ["*"] }, org = "demo-fictive"
    const at = (minute: number) => "2026-11-21T10:0" + minute + ":00Z"
    for (const minute of [0, 1]) {
      expect((await svc.reserveLlmCall(org, actor, 2, at(minute), 10)).callsToday).toBe(1)
      expect(await svc.refundLlmCall(org, actor, null, at(minute))).toEqual({
        callsToday: 0, organizationCallsToday: 0,
        failedCallsToday: minute + 1, organizationFailedCallsToday: minute + 1,
      })
    }
    await expect(svc.reserveLlmCall(org, actor, 2, at(2), 10)).rejects.toBeInstanceOf(WorkspaceBudgetExceeded)
    expect((await svc.getLlmUsage(org, actor, at(3))).callsToday).toBe(0)
    // Another user of the organization is not blocked, and the next day starts clean.
    expect((await svc.reserveLlmCall(org, { ...actor, id: "usr-2" }, 2, at(4), 10)).callsToday).toBe(1)
    expect((await svc.reserveLlmCall(org, actor, 2, "2026-11-22T08:00:00Z", 10)).callsToday).toBe(1)
    expect((await svc.getLlmUsage(org, actor, "2026-11-22T08:01:00Z")).failedCallsToday).toBe(0)
  })
})

describe("AG-01 — the outgoing prompt contains no third-party name", () => {
  const names = collectThirdPartyNames(defaultDataset())
  const customer = defaultDataset().sales[0].customer
  const assertNoName = (messages: LlmMessage[]) => {
    const outgoing = foldName(messages.map((m) => m.content).join("\n"))
    for (const { name } of names) expect(outgoing, name).not.toContain(foldName(name))
  }

  it.each(["revenue_growth", "financial_strategy", "supply_chain_intelligence", "business_strategy", "director"])(
    "%s: findings, question and history are pseudonymised; the answer gets the names back", async (agent) => {
      expect(names.length).toBeGreaterThan(0)
      const { app, sent } = appWith((messages) => {
        const alias = /CLIENT_\d+/.exec(messages.at(-1)!.content.split(DATA_BLOCK_CLOSE)[1])![0]
        return { model: "stub-model", content: "Vérifier le dossier de " + alias + " avant toute relance." }
      })
      const ask = (message: string) => request(app).post(base + "/chat/" + agent).set(admin())
        .send({ agency: "all", turnId: crypto.randomUUID(), message })
      // The user types the name without accents and in another case.
      const typed = foldName(customer).toUpperCase()
      const first = await ask("Explique en détail la situation et les contrôles humains pour " + typed + " ?")
      expect(first.status).toBe(200)
      expect(first.body.mode).toBe("llm_grounded")
      expect(sent).toHaveLength(1)
      assertNoName(sent[0])
      // Instructions only in the system message; ERP data in a delimited block of the user turn.
      expect(sent[0][0].role).toBe("system")
      expect(sent[0][0].content).not.toContain("constats\":")
      const userTurn = sent[0].at(-1)!
      expect(userTurn.role).toBe("user")
      expect(userTurn.content.startsWith(DATA_BLOCK_OPEN)).toBe(true)
      expect(userTurn.content.split(DATA_BLOCK_CLOSE)[1]).toMatch(/pour CLIENT_\d+ \?$/)
      // The stored answer, shown to the authorised user, carries the real name again.
      expect(first.body.message.content).toBe("Vérifier le dossier de " + customer + " avant toute relance.")
      expect(first.body.context.pseudonymizedThirdParties).toBeGreaterThanOrEqual(1)

      // Second turn: the history now holds the real name; it is pseudonymised again.
      const second = await ask("Et quelles pièces justificatives faut-il réunir pour " + customer + " ?")
      expect(second.status).toBe(200)
      expect(sent).toHaveLength(2)
      expect(sent[1].length).toBeGreaterThan(2)
      assertNoName(sent[1])
      expect(sent[1].slice(1, -1).map((m) => m.content).join("\n")).toMatch(/CLIENT_\d+/)
    })

  it("the test is not vacuous: without the names removed, findings would carry them", async () => {
    const { app, sent } = appWith(() => ({ model: "stub-model", content: "Rien à signaler." }))
    const r = await request(app).post(base + "/chat/revenue_growth").set(admin())
      .send({ agency: "all", turnId: crypto.randomUUID(), message: "Explique en détail les opportunités et les contrôles humains." })
    expect(r.status).toBe(200)
    const block = sent[0].at(-1)!.content.split(DATA_BLOCK_CLOSE)[0].slice(DATA_BLOCK_OPEN.length)
    const data = JSON.parse(block)
    expect(data.constats.length).toBeGreaterThan(0)
    expect(JSON.stringify(data.constats)).toMatch(/CLIENT_\d+/)
    expect(r.body.context.pseudonymizedThirdParties).toBeGreaterThanOrEqual(1)
  })
})
