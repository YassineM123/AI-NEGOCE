// Throwaway ERP database for the E2E stack, built from the canonical synthetic dataset.
//
// The journeys assert exact figures (for instance the Copilot revenue), so the database cannot
// be a copy of the developer's var/ai-negoce.db: the local launcher re-seeds that file with a
// later period end, and it may hold manual entries. The same canonical dataset as the Vitest
// suites is used instead (tests/qa/support/canonical-dataset.ts: default seed, period ending
// CANONICAL_PERIOD_END), seeded into a file of its own. var/ai-negoce.db is never read.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { CANONICAL_PERIOD_END, resolveQaDatasetDir } from "../../qa/support/canonical-dataset.ts"

const target = path.resolve(process.env.ERP_DB_FILE ?? "var/e2e-ai-negoce.db")
const csvDir = path.resolve(resolveQaDatasetDir(), "csv")

if (!fs.existsSync(csvDir)) {
  console.error(`Jeu de données canonique introuvable: ${csvDir} (lancez npm run dataset:generate)`)
  process.exit(1)
}
// scripts/db-seed.ts replaces the target file and pins as_of to the dataset manifest.
const seeded = spawnSync(process.execPath, ["--import", "tsx", "scripts/db-seed.ts", csvDir, target], { stdio: "ignore" })
if (seeded.status !== 0) {
  console.error(`Création de la base E2E impossible depuis ${csvDir}`)
  process.exit(1)
}

const db = new DatabaseSync(target, { readOnly: true })
const asOf = (db.prepare("SELECT value FROM app_settings WHERE key = 'as_of'").get() as { value?: string } | undefined)?.value
db.close()
if (asOf !== CANONICAL_PERIOD_END) {
  console.error(`Base E2E non canonique: as_of ${asOf ?? "absent"}, attendu ${CANONICAL_PERIOD_END}`)
  process.exit(1)
}
console.log(`Base E2E prête: ${target} (jeu canonique, as_of ${asOf})`)
