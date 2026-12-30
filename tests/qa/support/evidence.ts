// Where a test run writes its evidence files.
//
// reports/evidence/ is tracked by Git: an ordinary `npm test` must leave the working tree
// untouched, so its output goes to var/qa/evidence/ (git-ignored). The tracked evidence is
// refreshed only on an explicit request: a named campaign (QA_PHASE=initial|final, as in the
// documented QA procedure) or QA_REFRESH_EVIDENCE=1.
import fs from "node:fs"
import path from "node:path"

export const QA_PHASE = process.env.QA_PHASE ?? "adhoc"
export const REFRESH_TRACKED_EVIDENCE = Boolean(process.env.QA_PHASE) || process.env.QA_REFRESH_EVIDENCE === "1"
export const EVIDENCE_DIR = REFRESH_TRACKED_EVIDENCE ? "reports/evidence" : "var/qa/evidence"

/** Path of an evidence file in the directory of this run (created when missing). */
export function evidenceFile(name: string) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true })
  return path.join(EVIDENCE_DIR, name)
}
