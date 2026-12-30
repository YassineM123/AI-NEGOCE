/**
 * SEC-01 — startup check of the PostgreSQL connection role.
 *
 * Tenant isolation relies on row-level security, and every tenant statement runs after
 * `SET LOCAL ROLE ai_negoce_app` (server/store.ts, tenantTx). That switch protects nothing
 * when the role the API LOGS IN with is a superuser or has BYPASSRLS: one statement issued
 * outside a tenant transaction would then read every organization.
 *
 * - production: the process refuses to start with such a role, and also when the role
 *   cannot be read at all (fail closed);
 * - elsewhere (local sandbox, tests): one warning line, nothing is blocked. The local
 *   launcher creates its cluster with `initdb -U <user>`, hence a superuser, on purpose.
 *
 * The decision is a pure function so that it can be tested without a database.
 */
import { Client } from "pg"

/** Restricted role every tenant transaction switches to (created by migration 002). */
export const APP_ROLE = "ai_negoce_app"

export type ConnectionRole = {
  currentUser: string
  superuser: boolean
  bypassRls: boolean
  /** May this login role `SET ROLE ai_negoce_app`? null when that role does not exist yet. */
  memberOfAppRole: boolean | null
}

export type RoleDecision = {
  /** false = the process must not start. */
  start: boolean
  /** Reason of the refusal, or a warning to log once; null when there is nothing to say. */
  message: string | null
}

const REMEDY =
  `Connect with a dedicated login role created NOSUPERUSER NOBYPASSRLS and member of ${APP_ROLE}; ` +
  "keep the owner role for migrations only (docs/SECURITY_MODEL.md)."

export function decideConnectionRole(role: ConnectionRole, nodeEnv: string | undefined): RoleDecision {
  const production = nodeEnv === "production"
  const privileges = [role.superuser ? "SUPERUSER" : null, role.bypassRls ? "BYPASSRLS" : null].filter(Boolean)
  if (privileges.length) {
    const fact = `PostgreSQL connection role "${role.currentUser}" has ${privileges.join(" and ")}: row-level security does not apply to it outside a tenant transaction.`
    return production
      ? { start: false, message: `${fact} Refusing to start in production. ${REMEDY}` }
      : { start: true, message: `${fact} Tolerated outside production only. ${REMEDY}` }
  }
  if (role.memberOfAppRole === false) {
    const fact = `PostgreSQL connection role "${role.currentUser}" is not a member of ${APP_ROLE}: every tenant transaction would fail on SET LOCAL ROLE.`
    return production
      ? { start: false, message: `${fact} Refusing to start in production. Run: GRANT ${APP_ROLE} TO "${role.currentUser}".` }
      : { start: true, message: fact }
  }
  if (role.memberOfAppRole === null)
    return { start: true, message: `Role ${APP_ROLE} does not exist in this database: migrations have not been applied (npm run migrate).` }
  return { start: true, message: null }
}

/** When the role could not be read: unknown is not "safe" in production. */
export function decideUnreadableRole(reason: string, nodeEnv: string | undefined): RoleDecision {
  return nodeEnv === "production"
    ? { start: false, message: `PostgreSQL connection role could not be verified (${reason}). Refusing to start in production.` }
    : { start: true, message: `PostgreSQL connection role could not be verified (${reason}).` }
}

type Queryable = { query(text: string): Promise<{ rows: unknown[] }> }

// Catalog read only; `MEMBER` is understood by every supported PostgreSQL version.
const ROLE_QUERY = `
  SELECT current_user::text AS "currentUser",
         r.rolsuper AS "superuser",
         r.rolbypassrls AS "bypassRls",
         CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}')
              THEN pg_has_role(current_user, '${APP_ROLE}', 'MEMBER')
              ELSE NULL END AS "memberOfAppRole"
    FROM pg_roles r
   WHERE r.rolname = current_user`

export async function readConnectionRole(db: Queryable): Promise<ConnectionRole> {
  const row = (await db.query(ROLE_QUERY)).rows[0] as Partial<ConnectionRole> | undefined
  if (!row || typeof row.currentUser !== "string" || typeof row.superuser !== "boolean" || typeof row.bypassRls !== "boolean")
    throw new Error("pg_roles returned no row for current_user")
  return {
    currentUser: row.currentUser,
    superuser: row.superuser,
    bypassRls: row.bypassRls,
    memberOfAppRole: typeof row.memberOfAppRole === "boolean" ? row.memberOfAppRole : null,
  }
}

/**
 * Opens one short-lived connection with the API's own URL and TLS policy (server/store.ts),
 * reads the role and returns the decision. Never throws; the reason of a failed read is the
 * driver's error code or message, which carries no credential.
 */
export async function verifyConnectionRole(databaseUrl: string, nodeEnv: string | undefined): Promise<RoleDecision> {
  const client = new Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
    ssl: nodeEnv === "production" ? { rejectUnauthorized: true } : undefined,
  })
  // A connection dropped while idle emits 'error'; without a listener that would be fatal.
  client.on("error", () => {})
  try {
    await client.connect()
    return decideConnectionRole(await readConnectionRole(client), nodeEnv)
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    const reason = typeof code === "string" ? code : error instanceof Error ? error.message : "unknown error"
    return decideUnreadableRole(reason, nodeEnv)
  } finally {
    await client.end().catch(() => {})
  }
}
