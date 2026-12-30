// The QA oracle (reports/evidence/bi_expected.json) is computed on the canonical synthetic
// dataset: default seed, period ending 2026-06-30. The local launcher builds the demo dataset
// with a later period end in datasets/synthetic/v1, which the demo database depends on. When
// that happens, the tests read a canonical copy generated under var/ instead of failing on (or
// overwriting) the demo data.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

export const CANONICAL_PERIOD_END = "2026-06-30"
const DEMO_DIR = "datasets/synthetic/v1"
const QA_DIR = "var/qa/synthetic-v1"

function periodEnd(dir: string): string | null {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"))
    return manifest?.scenario?.periodEnd ?? null
  } catch {
    return null
  }
}

/** Directory holding the canonical dataset, generating the copy once when needed. */
export function resolveQaDatasetDir(root = process.cwd()): string {
  if (process.env.QA_DATASET_DIR) return process.env.QA_DATASET_DIR
  const demo = path.resolve(root, DEMO_DIR)
  const demoEnd = periodEnd(demo)
  // Absent dataset: unchanged behaviour (dataset-backed suites skip themselves).
  if (demoEnd === null || demoEnd === CANONICAL_PERIOD_END) return DEMO_DIR
  const qa = path.resolve(root, QA_DIR)
  if (periodEnd(qa) !== CANONICAL_PERIOD_END) {
    const env = { ...process.env }
    delete env.SYNTHETIC_PERIOD_END
    delete env.SEED
    const result = spawnSync(process.execPath, ["--import", "tsx", "tools/dataset/generate.ts", qa], {
      cwd: root,
      env,
      stdio: "ignore",
    })
    if (result.status !== 0 || periodEnd(qa) !== CANONICAL_PERIOD_END)
      throw new Error(`Unable to generate the canonical QA dataset in ${QA_DIR}`)
  }
  return QA_DIR
}
