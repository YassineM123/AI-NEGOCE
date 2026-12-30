// CI guard for the PostgreSQL integration tests (*.pg.test.ts).
//
// These files skip themselves when TEST_DATABASE_URL is absent, and a skipped file is green:
// a broken row-level-security policy could then merge unnoticed. This script reads the Vitest
// JSON report of the run and fails unless EVERY *.pg.test.ts file of the repository was
// executed, with at least one test, none skipped and none failed.
//
//   npx vitest run .pg.test.ts --reporter=default --reporter=json --outputFile.json=<report>
//   node scripts/check-pg-tests.mjs <report>
import fs from "node:fs"
import path from "node:path"

const reportFile = process.argv[2]
if (!reportFile || !fs.existsSync(reportFile)) {
  console.error(`Vitest JSON report not found: ${reportFile ?? "(no path given)"}`)
  process.exit(1)
}

const ROOTS = ["server", "tests"]
const normalize = (file) => path.resolve(file).replaceAll("\\", "/").toLowerCase()
const expected = ROOTS.filter((root) => fs.existsSync(root))
  .flatMap((root) => fs.readdirSync(root, { recursive: true }).map((entry) => path.join(root, String(entry))))
  .filter((file) => file.endsWith(".pg.test.ts") && !file.includes("node_modules"))
  .sort()

const report = JSON.parse(fs.readFileSync(reportFile, "utf8"))
const byFile = new Map((report.testResults ?? []).map((result) => [normalize(result.name), result]))

const problems = []
for (const file of expected) {
  const result = byFile.get(normalize(file))
  if (!result) {
    problems.push(`${file}: not executed by this run`)
    continue
  }
  const statuses = (result.assertionResults ?? []).map((assertion) => assertion.status)
  const count = (status) => statuses.filter((s) => s === status).length
  const notRun = statuses.length - count("passed") - count("failed")
  if (statuses.length === 0) problems.push(`${file}: no test collected (${result.message || result.status})`)
  else if (count("failed")) problems.push(`${file}: ${count("failed")} test(s) failed`)
  else if (notRun) problems.push(`${file}: ${notRun} of ${statuses.length} test(s) skipped (is TEST_DATABASE_URL set?)`)
  else console.log(`ok  ${file} (${statuses.length} tests)`)
}

if (expected.length === 0) problems.push("no *.pg.test.ts file found: wrong working directory?")
if (problems.length) {
  console.error(`PostgreSQL tests incomplete:\n- ${problems.join("\n- ")}`)
  process.exit(1)
}
console.log(`All ${expected.length} PostgreSQL test files ran without a skipped test.`)
