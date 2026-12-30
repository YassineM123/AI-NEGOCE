/**
 * AG-01 — third-party names never leave the server towards a language-model provider.
 *
 * Before the call, every customer, supplier and representative name of the dataset
 * found in the outgoing text is replaced by an alias (CLIENT_1, FOURNISSEUR_1,
 * COLLABORATEUR_1). The mapping lives only for the duration of the request and is
 * used once more to put the names back in the answer shown to the authorised user.
 *
 * Limits, stated rather than hidden: detection is by exact name (case, accents and
 * spacing ignored). A partial name or a nickname typed by the user is not detected.
 */
import type { Dataset } from "../services.js"

export type ThirdPartyKind = "customer" | "supplier" | "representative"
export type ThirdParty = { name: string; kind: ThirdPartyKind }

const PREFIX: Record<ThirdPartyKind, string> = {
  customer: "CLIENT", supplier: "FOURNISSEUR", representative: "COLLABORATEUR",
}
const KIND_OF_PREFIX: Record<string, ThirdPartyKind> = {
  CLIENT: "customer", FOURNISSEUR: "supplier", COLLABORATEUR: "representative",
}
const ALIAS_SOURCE = "(?:CLIENT|FOURNISSEUR|COLLABORATEUR)\\\\?_\\d+"
const EDGE_BEFORE = "(?<![\\p{L}\\p{N}_])"
const EDGE_AFTER = "(?![\\p{L}\\p{N}_])"
const ACCENTS: Record<string, string> = {
  a: "aàáâãäå", c: "cç", e: "eèéêë", i: "iìíîï", n: "nñ", o: "oòóôõö", u: "uùúûü", y: "yýÿ",
}
const unaccent = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
/** Comparison key: accents, case and runs of white space are ignored. */
export const foldName = (s: string) => unaccent(s).toLowerCase().replace(/\s+/g, " ").trim()

/** Names shorter than this (once folded) are not searched: too ambiguous to replace. */
export const MIN_NAME_LENGTH = 3

/** Every distinct customer, supplier and representative name of the dataset. */
export function collectThirdPartyNames(dataset: Dataset): ThirdParty[] {
  const seen = new Set<string>(), out: ThirdParty[] = []
  const add = (name: unknown, kind: ThirdParty["kind"]) => {
    if (typeof name !== "string") return
    const key = foldName(name)
    if (key.length < MIN_NAME_LENGTH || /^[\d\s.,-]+$/.test(key) || seen.has(key)) return
    seen.add(key); out.push({ name: name.trim(), kind })
  }
  for (const s of dataset.sales) add(s.customer, "customer")
  for (const r of dataset.receivables) add(r.customer, "customer")
  for (const c of dataset.customerProfiles ?? []) add(c.name, "customer")
  for (const d of dataset.supplierDocuments ?? []) add(d.supplier, "supplier")
  for (const p of dataset.procurementLines ?? []) add(p.supplier, "supplier")
  for (const s of dataset.sales) add(s.representative, "representative")
  return out
}

/** Pattern for one name: accent-insensitive letters, any white space between words. */
function namePattern(name: string) {
  return name.trim().split(/\s+/).map((word) => [...word].map((ch) => {
    const base = unaccent(ch).toLowerCase()
    if (base.length === 1 && ACCENTS[base]) return "[" + ACCENTS[base] + "]"
    return ch.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
  }).join("")).join("\\s+")
}

export type Pseudonymizer = {
  /** Text safe to send: names replaced by aliases. */
  mask(text: string): string
  /** Answer for the user: aliases created by this request replaced by the names. */
  unmask(text: string): string
  /** Number of distinct third parties replaced so far. */
  count(): number
  /** Names replaced so far (for tests and audit counts; never to be logged in clear). */
  replacedNames(): string[]
}

export function createPseudonymizer(parties: ThirdParty[]): Pseudonymizer {
  const known = parties.map((p) => ({ ...p, key: foldName(p.name) }))
    .filter((p) => p.key.length >= MIN_NAME_LENGTH)
  const aliasOf = new Map<string, string>()          // folded name or literal -> alias
  const original = new Map<string, string>()         // alias -> text restored in the answer
  const counters: Record<ThirdPartyKind, number> = { customer: 0, supplier: 0, representative: 0 }
  const names: string[] = []
  const alias = (key: string, restored: string, kind: ThirdPartyKind, isName: boolean) => {
    const existing = aliasOf.get(key)
    if (existing) return existing
    const made = PREFIX[kind] + "_" + (++counters[kind])
    aliasOf.set(key, made); original.set(made, restored)
    if (isName) names.push(restored)
    return made
  }
  const mask = (input: string) => {
    if (!input) return input
    const text = input.normalize("NFC")
    const folded = foldName(text)
    // Longest names first, so that a name containing another one wins.
    const found = known.filter((p) => folded.includes(p.key)).sort((a, b) => b.key.length - a.key.length)
    // One pass: text produced by a replacement is never scanned again. A token of
    // the input that already looks like an alias gets its own alias, so that it
    // can neither collide with ours nor be "restored" into somebody's name.
    const pattern = new RegExp(EDGE_BEFORE + "(?:(" + ALIAS_SOURCE + ")" +
      found.map((p) => "|(" + namePattern(p.name) + ")").join("") + ")" + EDGE_AFTER, "giu")
    return text.replace(pattern, (match: string, literal: string | undefined, ...groups: unknown[]) => {
      if (literal !== undefined) {
        const prefix = literal.slice(0, literal.search(/\\?_/)).toUpperCase()
        return alias("literal:" + literal, literal, KIND_OF_PREFIX[prefix] ?? "customer", false)
      }
      const index = groups.slice(0, found.length).findIndex((g) => g !== undefined)
      if (index < 0) return match
      return alias("name:" + found[index].key, found[index].name, found[index].kind, true)
    })
  }
  const unmask = (text: string) => {
    if (!text || original.size === 0) return text
    return text.replace(new RegExp(EDGE_BEFORE + "(CLIENT|FOURNISSEUR|COLLABORATEUR)\\\\?_(\\d+)" + EDGE_AFTER, "giu"),
      (match: string, prefix: string, n: string) => original.get(prefix.toUpperCase() + "_" + Number(n)) ?? match)
  }
  return { mask, unmask, count: () => names.length, replacedNames: () => [...names] }
}
