import { createApp, defaultDependencies, type Dependencies } from "./app.js"
import { verifyConnectionRole } from "./db-role-check.js"
// A promise rejection or exception nobody handled leaves the process in an unknown state:
// log it and stop with a failure code, so the supervisor restarts a clean process instead of
// keeping a half-working one. Only the error name, message and stack are written.
const fatal = (kind: string) => (reason: unknown) => {
  const error = reason instanceof Error ? reason : new Error(String(reason))
  console.error(`[fatal] ${kind}: ${error.stack ?? error.message}`)
  process.exitCode = 1
  // Leave a moment for the log line to flush, then exit even if handles remain open.
  setTimeout(() => process.exit(1), 100).unref()
}
process.on("unhandledRejection", fatal("unhandledRejection"))
process.on("uncaughtException", fatal("uncaughtException"))
let deps: Dependencies
try {
  deps = defaultDependencies()
} catch (error) {
  // Invalid or incomplete configuration: refuse to start (fail closed).
  console.error(`[config] ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
if (!deps.config.DATABASE_URL)
  console.warn(
    "[store] DATABASE_URL absent: in-memory store. Documents, extractions and audit logs are lost on restart (files stay in UPLOAD_DIR). Run `npm run db:dev:up` and `npm run migrate` for persistent storage.",
  )
if (deps.config.AUTH_MODE === "local-dev")
  console.warn(
    `[auth] AUTH_MODE=local-dev: development identities active, reachable only from this machine (${deps.config.HOST}). Never use this mode on a shared or exposed server.`,
  )
// SEC-01: the role the API logs in with must not be able to bypass row-level security.
// Production waits for the answer and refuses to start; elsewhere it is one warning line
// and the listener is not delayed (the local sandbox runs as the cluster's own superuser).
if (deps.config.DATABASE_URL) {
  const verification = verifyConnectionRole(deps.config.DATABASE_URL, deps.config.NODE_ENV)
  if (deps.config.NODE_ENV === "production") {
    const decision = await verification
    if (!decision.start) {
      console.error(`[database] ${decision.message}`)
      process.exit(1)
    }
    if (decision.message) console.warn(`[database] ${decision.message}`)
  } else
    void verification.then((decision) => {
      if (decision.message) console.warn(`[database] ${decision.message}`)
    })
}
const app = createApp(deps)
const server = app.listen(deps.config.API_PORT, deps.config.HOST, (error?: Error) => {
  // Express 5 reports bind failures here as well as through the 'error' event.
  if (error) return
  const address = server.address()
  const bound = typeof address === "object" && address ? `${address.address}:${address.port}` : String(address)
  console.log(`AI-NEGOCE API listening on ${bound} (auth: ${deps.config.AUTH_MODE})`)
})
// A port already in use (or a forbidden address) must stop the process, not leave it half-started.
server.on("error", (error) => {
  console.error(`[server] cannot listen on ${deps.config.HOST}:${deps.config.API_PORT}: ${error.message}`)
  process.exit(1)
})
async function shutdown() {
  server.close(async () => {
    await deps.ocr.close?.()
    await deps.store.close()
    deps.erpDb?.close()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}
process.on("SIGTERM", shutdown)
process.on("SIGINT", shutdown)
