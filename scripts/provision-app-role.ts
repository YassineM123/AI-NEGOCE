// SEC-01 — creates or updates the login role the API and the worker connect with.
//   DATABASE_URL       owner connection (the role that runs the migrations)
//   APP_DB_USER        login role to provision, e.g. ai_negoce_login
//   APP_DB_PASSWORD    its password (never logged)
//   tsx scripts/provision-app-role.ts
// Run after `npm run migrate`, with the same owner connection. Idempotent: a second run
// re-applies the attributes and the password, so it also serves password rotation.
//
// The role is LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION and a
// member of ai_negoce_app, which holds every table grant (migrations 002 to 009). The API
// then reads tenant tables only through `SET LOCAL ROLE ai_negoce_app` with row-level
// security applied, and server/db-role-check.ts lets it start in production.
import { Client } from "pg"

const APP_ROLE = "ai_negoce_app"
const url = process.env.DATABASE_URL
const user = process.env.APP_DB_USER
const password = process.env.APP_DB_PASSWORD
if (!url) throw new Error("DATABASE_URL is required (owner connection)")
if (!user || !/^[a-z_][a-z0-9_]{0,62}$/.test(user)) throw new Error("APP_DB_USER is required: lowercase letters, digits and underscores")
if (user === APP_ROLE) throw new Error(`APP_DB_USER must differ from ${APP_ROLE}, which stays NOLOGIN`)
if (!password || password.length < 16) throw new Error("APP_DB_PASSWORD is required (16 characters or more)")

const client = new Client({ connectionString: url })
await client.connect()
try {
  const owner = (await client.query<{ current_user: string }>("SELECT current_user::text AS current_user")).rows[0]!.current_user
  if (owner === user) throw new Error("APP_DB_USER must differ from the owner role of DATABASE_URL")
  const role = client.escapeIdentifier(user)
  await client.query("BEGIN")
  try {
    // Migration 002 creates it; kept here so that the order of the two steps does not matter.
    const appRole = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [APP_ROLE])
    if (!appRole.rowCount) await client.query(`CREATE ROLE ${APP_ROLE} NOLOGIN`)
    const existing = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [user])
    if (!existing.rowCount) await client.query(`CREATE ROLE ${role} LOGIN`)
    // Utility statements take no bind parameter: the password goes through the driver's
    // literal escaping.
    await client.query(
      `ALTER ROLE ${role} WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION INHERIT PASSWORD ${client.escapeLiteral(password)}`,
    )
    await client.query(`GRANT ${APP_ROLE} TO ${role}`)
    const check = await client.query<{ rolsuper: boolean; rolbypassrls: boolean; member: boolean }>(
      `SELECT rolsuper, rolbypassrls, pg_has_role(rolname, '${APP_ROLE}', 'MEMBER') AS member FROM pg_roles WHERE rolname = $1`,
      [user],
    )
    const row = check.rows[0]
    if (!row || row.rolsuper || row.rolbypassrls || !row.member) throw new Error(`Role ${user} is not in the expected state after provisioning`)
    await client.query("COMMIT")
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  }
  console.log(`Login role ${user} ready: NOSUPERUSER, NOBYPASSRLS, member of ${APP_ROLE}`)
} finally {
  await client.end()
}
