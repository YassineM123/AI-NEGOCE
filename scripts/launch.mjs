// One-click local launcher (Windows): double-click START-AI-NEGOCE.cmd, or `npm run launch`.
// First run: installs dependencies, creates a private .env, a portable PostgreSQL under var/ and
// the fictional demo snapshot. Later runs only start what is needed. Local sandbox only.
// Existing data is never replaced: each setup step runs only when its result is missing.
import { spawn, spawnSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
process.chdir(root)
const PG_PACKAGE = "@embedded-postgres/windows-x64"
const PG_VERSION = "17.12.0-beta.19"
const PORTAL = "http://127.0.0.1:8444"
const ERP = "http://127.0.0.1:8443"
// Page opened by the button: the connected Intelligence Suite, signed in to the local sandbox.
// The design mock-up (hard-coded fictional figures) stays reachable from the suite side menu.
const HOME = `${PORTAL}/suite?connect=sandbox`
const MOCKUP = `${PORTAL}/platform/suite-preview/`
const stateDir = path.resolve("var/launcher")
const pgHome = path.resolve("var/postgres")
const pgData = path.join(pgHome, "data")
const pgBin = (name) => path.join(pgHome, "node_modules", PG_PACKAGE, "native/bin", `${name}.exe`)

const children = []
let startedPostgres = false
let stopping = false
const step = (text) => console.log(`\n=== ${text}`)

function run(command, args, options = {}) {
  // stdin is not shared: with --stop-on-stdin-close it is a pipe we are reading, and npm would hang on it.
  const result = spawnSync(command, args, { stdio: ["ignore", "inherit", "inherit"], ...options })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Command failed (${result.status}): ${path.basename(command)} ${args.join(" ")}`)
}
// npm is a .cmd file on Windows and needs a shell; every argument below is a fixed string.
const npm = (command, env = {}) => run(`npm ${command}`, [], { shell: true, env: { ...process.env, ...env } })

const portOpen = (port) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" })
    socket.once("connect", () => (socket.destroy(), resolve(true)))
    socket.once("error", () => resolve(false))
  })

async function responds(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(3000) })).ok
  } catch {
    return false
  }
}

async function waitFor(url, label, seconds = 120) {
  for (let i = 0; i < seconds; i++) {
    if (await responds(url)) return console.log(`  OK  ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  throw new Error(`${label} did not respond at ${url}. See the messages above.`)
}

/** Reinstalls only when the lockfile differs from the one last installed by this launcher. */
function installDependencies(name, folder) {
  const lock = fs.readFileSync(path.join(folder, "package-lock.json"))
  const hash = crypto.createHash("sha256").update(lock).digest("hex")
  const stamp = path.join(stateDir, `${name}.lock-hash`)
  const installed = fs.existsSync(path.join(folder, "node_modules/vite/bin/vite.js"))
  if (installed && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === hash) return
  step(`Installing ${name} dependencies (a few minutes the first time)`)
  npm(`--prefix ${folder} ci --no-audit --no-fund`)
  fs.writeFileSync(stamp, hash)
}

function ensureEnv() {
  if (!fs.existsSync(".env")) {
    step("Creating a private .env with a random database password")
    const password = crypto.randomBytes(18).toString("hex")
    const text = fs
      .readFileSync(".env.example", "utf8")
      .replace(/^POSTGRES_PASSWORD=.*$/m, `POSTGRES_PASSWORD=${password}\nPOSTGRES_PORT=55432`)
      .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=postgresql://ai_negoce:${password}@127.0.0.1:55432/ai_negoce`)
    fs.writeFileSync(".env", text, { flag: "wx" })
  }
  process.loadEnvFile(".env")
  if (process.env.NODE_ENV === "production" || process.env.AUTH_MODE !== "local-dev")
    throw new Error("This launcher is for the local sandbox only: .env must have AUTH_MODE=local-dev and not NODE_ENV=production.")
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing from .env.")
  const url = new URL(process.env.DATABASE_URL)
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("DATABASE_URL must point to this computer (127.0.0.1).")
  return { port: Number(url.port || 5432), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: url.pathname.slice(1) }
}

async function ensurePostgres(db) {
  if (await portOpen(db.port)) return console.log(`PostgreSQL already running on port ${db.port}`)
  if (!fs.existsSync(pgBin("postgres"))) {
    step("Downloading portable PostgreSQL into var/postgres")
    fs.mkdirSync(pgHome, { recursive: true })
    fs.writeFileSync(path.join(pgHome, "package.json"), '{"private":true}\n')
    npm(`--prefix "${pgHome}" install --save-exact --no-audit --no-fund ${PG_PACKAGE}@${PG_VERSION}`)
  }
  if (!fs.existsSync(path.join(pgData, "PG_VERSION"))) {
    step("Creating the local database")
    const passwordFile = path.join(stateDir, "pg-password.tmp")
    fs.writeFileSync(passwordFile, db.password)
    try {
      run(pgBin("initdb"), ["-D", pgData, "-U", db.user, "-A", "scram-sha-256", `--pwfile=${passwordFile}`, "-E", "UTF8", "--locale=C"])
    } finally {
      fs.rmSync(passwordFile, { force: true })
    }
  }
  step(`Starting PostgreSQL on port ${db.port}`)
  // stdio "ignore": the server inherits these handles and would otherwise keep them open.
  run(pgBin("pg_ctl"), ["start", "-w", "-D", pgData, "-l", path.join(stateDir, "postgres.log"), "-o", `-p ${db.port} -h 127.0.0.1`], { stdio: "ignore" })
  startedPostgres = true
}

async function ensureData(db) {
  const { default: pg } = await import("pg")
  const connection = { host: "127.0.0.1", port: db.port, user: db.user, password: db.password }
  const query = async (database, sql, values) => {
    const client = new pg.Client({ ...connection, database })
    await client.connect()
    try {
      return await client.query(sql, values)
    } finally {
      await client.end()
    }
  }
  const exists = await query("postgres", "SELECT 1 FROM pg_database WHERE datname = $1", [db.database])
  if (!exists.rowCount) await query("postgres", `CREATE DATABASE ${pg.escapeIdentifier(db.database)}`)

  step("Updating the database structure")
  npm("run migrate")

  const snapshot = await query(db.database, "SELECT 1 FROM analytics_datasets WHERE organization_id = $1", ["demo-fictive"])
  if (snapshot.rowCount) return
  step("Loading the fictional demo data (first run only)")
  if (!fs.existsSync(path.resolve(process.env.ERP_DB_FILE ?? "var/ai-negoce.db"))) {
    if (!fs.existsSync("datasets/synthetic/v1/csv")) npm("run dataset:generate", { SYNTHETIC_PERIOD_END: "2026-10-20" })
    npm("run db:seed")
  }
  npm("run analytics:seed -- --source=synthetic")
}

function start(label, args) {
  const child = spawn(process.execPath, args, { stdio: ["ignore", "inherit", "inherit"] })
  children.push(child)
  child.on("exit", (code) => {
    if (!stopping) console.error(`\n[launcher] ${label} stopped unexpectedly (code ${code}).`)
  })
}

function stop(code) {
  if (stopping) return
  stopping = true
  console.log("\nStopping AI-NEGOCE...")
  // Only process trees started here; /T includes the API and BI servers the portal launched.
  for (const child of children)
    if (child.exitCode === null) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" })
  if (startedPostgres) spawnSync(pgBin("pg_ctl"), ["stop", "-m", "fast", "-w", "-D", pgData], { stdio: "ignore" })
  process.exit(code)
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(signal, () => stop(0))
// Used by the desktop application: it holds our stdin open, so closing (or crashing) it stops everything.
if (process.argv.includes("--stop-on-stdin-close")) process.stdin.on("end", () => stop(0)).on("error", () => stop(0)).resume()

const openBrowser = () => {
  if (!process.argv.includes("--no-open")) spawn("explorer.exe", [HOME], { stdio: "ignore", detached: true }).unref()
}

try {
  if (process.platform !== "win32") throw new Error("This launcher supports Windows only; see docs/UNIFIED_POSTGRES_DEMO.md.")
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error("Node.js 22 or newer is required: https://nodejs.org")
  if (await responds(PORTAL)) {
    console.log(`AI-NEGOCE is already running: ${HOME}`)
    openBrowser()
    process.exit(0)
  }
  fs.mkdirSync(stateDir, { recursive: true })
  const db = ensureEnv()
  installDependencies("main", ".")
  installDependencies("bi-standard-v6", "dashboards/bi-standard-v6")
  await ensurePostgres(db)
  await ensureData(db)

  step("Starting the applications")
  const vite = "node_modules/vite/bin/vite.js"
  // The portal also starts the API, BI 360 and BI Standard V6.
  start("Portal", [vite, "--config", "dashboards/agentic-ai/vite.config.ts"])
  await waitFor(PORTAL, "Portal")
  await waitFor(`${PORTAL}/api/v1/readyz`, "API and database")
  await waitFor(`${PORTAL}/platform/bi/`, "BI 360")
  await waitFor(`${PORTAL}/platform/bi-v6/`, "BI Standard V6")
  await waitFor(`${PORTAL}/platform/ds/`, "Data Science")
  // Started after the API so that it reuses it instead of launching a second one.
  start("ERP / Copilot", [vite])
  await waitFor(ERP, "ERP / Copilot")
  start("Reminder worker", ["node_modules/tsx/dist/cli.mjs", "server/agents/workspace-worker.ts"])

  console.log(`\nAI-NEGOCE is ready\n  Intelligence Suite (opened now):    ${HOME}\n  Design mock-up (fictional figures): ${MOCKUP}\n  Legacy portal:                      ${PORTAL}\n  ERP / Copilot:                      ${ERP}\n\nKeep this window open. Press Ctrl+C to stop everything.`)
  openBrowser()
} catch (error) {
  console.error(`\n[launcher] ${error instanceof Error ? error.message : String(error)}`)
  stop(1)
}
