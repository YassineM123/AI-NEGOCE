import { defineConfig, devices } from "@playwright/test"
import os from "node:os"
import path from "node:path"

// Isolated E2E stack: its own API (default 3101, its own ERP database, temp uploads) and
// its own Vite dev server (default 5174) so the developer's running servers are never touched.
// ERP_DB_FILE points at a throwaway database built from the canonical synthetic dataset
// (tests/e2e/support/erp-db.ts), never at a copy of the developer's var/ai-negoce.db: the suite
// asserts exact figures and must give the same result on any machine and any calendar day.
const API_PORT = process.env.E2E_API_PORT ?? "3101"
const WEB_PORT = process.env.E2E_WEB_PORT ?? "5174"
const API = `http://127.0.0.1:${API_PORT}/api/v1`
const WEB = `http://localhost:${WEB_PORT}`
// The JSON report of an ordinary run goes to a git-ignored directory. The tracked evidence under
// reports/evidence/ is refreshed only on request (QA_PHASE=<campaign> or QA_REFRESH_EVIDENCE=1),
// with the same rule as the Vitest suites (tests/qa/support/evidence.ts).
const EVIDENCE_DIR = process.env.QA_PHASE || process.env.QA_REFRESH_EVIDENCE === "1" ? "reports/evidence" : "var/qa/evidence"
export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "test-results",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: `${EVIDENCE_DIR}/playwright_${process.env.QA_PHASE ?? "adhoc"}.json` }]],
  use: { baseURL: WEB, channel: "chrome", trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel: "chrome" } },
  ],
  webServer: [
    {
      // Rebuild the throwaway ERP database from the canonical dataset before the API starts.
      command: "npx tsx tests/e2e/support/erp-db.ts",
      env: { ERP_DB_FILE: process.env.E2E_DB_FILE ?? path.resolve("var/e2e-ai-negoce.db") },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "npx tsx server/index.ts",
      url: `${API}/livez`,
      env: {
        API_PORT,
        NODE_ENV: "development",
        // Explicit local development identities; the API binds to loopback only.
        AUTH_MODE: "local-dev",
        HOST: "127.0.0.1",
        LOG_LEVEL: "silent",
        FRONTEND_ORIGIN: WEB,
        ERP_DB_FILE: process.env.E2E_DB_FILE ?? path.resolve("var/e2e-ai-negoce.db"),
        UPLOAD_DIR: path.join(os.tmpdir(), "ai-negoce-e2e-uploads"),
        RATE_LIMIT_PER_MINUTE: "1000",
        // Two browser projects replay the same uploads and questions with one identity.
        RATE_LIMIT_UPLOAD_PER_MINUTE: "1000",
        RATE_LIMIT_COPILOT_PER_MINUTE: "1000",
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      url: WEB,
      env: { PORT: WEB_PORT, VITE_API_URL: API, VITE_DEV_IDENTITY: "admin" },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
