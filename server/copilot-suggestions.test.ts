// Every question the assistant suggests must be one it really answers (audit AG-13).
// The lists are the ones the server and the 8443 screen use: adding a prompt the router
// declines fails this file.
import { describe, expect, it } from "vitest"
import { COPILOT_FOLLOWUPS, processConversationalQuery } from "./copilot-engine.js"
import { defaultDataset } from "./services.js"
import { MockLlmProvider } from "./llm/mock-provider.js"
import { BI_TAB_QUESTIONS, DEFAULT_FOLLOW_UPS, SUGGESTED_PROMPTS } from "../src/copilotPrompts.js"

const dataset = defaultDataset()
const llm = new MockLlmProvider()
const askCopilot = (question: string, extra: { from?: string; to?: string } = {}) =>
  processConversationalQuery(question, { scope: "*", erpDb: null, dataset, llm, ...extra })

const suggested = [
  ...Object.values(COPILOT_FOLLOWUPS),
  ...SUGGESTED_PROMPTS,
  ...DEFAULT_FOLLOW_UPS,
  ...Object.values(BI_TAB_QUESTIONS),
]

describe("Copilot suggested questions", () => {
  it.each(suggested.map((entry) => [entry.question, entry.tool]))("« %s » is answered by %s", async (question, tool) => {
    const answer = await askCopilot(question)
    expect(answer.status).toBe("ok")
    expect(answer.tool).toBe(tool)
    expect(answer.sources.length).toBeGreaterThan(0)
  })

  it("only offers follow-ups taken from the supported list", async () => {
    const supported = new Set<string>(Object.values(COPILOT_FOLLOWUPS).map((entry) => entry.question))
    for (const question of ["Quelle est la marge brute ?", "bonjour", "Quels sont les salaires ?", "Quel temps fait-il ?", "Compare les agences"]) {
      const answer = await askCopilot(question)
      expect(answer.followups?.length).toBeGreaterThan(0)
      for (const followup of answer.followups ?? []) expect(supported.has(followup)).toBe(true)
    }
  })
})

describe("Copilot wording", () => {
  it("presents itself as a rule-based assistant, not as an AI", async () => {
    const answer = await askCopilot("bonjour")
    expect(answer.tool).toBe("conversation")
    expect(answer.answer).toContain("assistant à règles (réponses déterministes)")
    expect(answer.answer).not.toMatch(/intelligence artificielle|certifi/i)
  })

  it("does not write a causal explanation for a margin question", async () => {
    const answer = await askCopilot("Pourquoi notre marge a-t-elle baissé en février ?")
    expect(answer.status).toBe("ok")
    expect(answer.answer).toContain("Aucune explication causale n'est calculée")
    expect(answer.answer).not.toMatch(/mix produit|impact direct|varie selon/i)
    // "février" is not turned into a date range: the answer says which period was used.
    expect(answer.answer).toContain("période : toutes dates")
    expect(answer.answer).toContain("« février ») n'est pas interprétée")
  })

  it("states the period really used when date filters are sent", async () => {
    const answer = await askCopilot("Pourquoi notre marge a-t-elle baissé en février ?", { from: "2026-02-01", to: "2026-02-28" })
    expect(answer.answer).toContain("période : 2026-02-01 → 2026-02-28")
    expect(answer.answer).not.toContain("n'est pas interprétée")
  })

  it("says which French question a Derja keyword was mapped to", async () => {
    const answer = await askCopilot("9addech el ca ?")
    expect(answer.status).toBe("ok")
    expect(answer.tool).toBe("kpi_overview")
    expect(answer.answer).toContain("Question comprise par mots-clés comme : « Quel est le chiffre d'affaires ? »")
  })

  it("never claims certified ERP data in an Arabic answer", async () => {
    const answer = await askCopilot("قداش المبيعات ؟")
    expect(answer.answer).not.toMatch(/معتمدة|certifi/i)
  })

  it("declines dormant stock without the ERP sandbox instead of answering low stock", async () => {
    const answer = await askCopilot("شنوة السلعة الراقدة في الستوك ؟")
    expect(answer.tool).not.toBe("low_stock")
  })

  it("does not take a short Derja question for a greeting", async () => {
    const answer = await askCopilot("chfama fel stock ra9da ?")
    expect(answer.tool).not.toBe("conversation")
    expect((await askCopilot("chfama")).tool).toBe("conversation")
  })
})
