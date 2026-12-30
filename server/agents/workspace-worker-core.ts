/**
 * SEC-01 (worker part) — database access rules of the Agentic worker, kept in a
 * module without side effects so that they can be tested.
 *
 * 1. Tenant data is only reached through `AgenticWorkspace`, i.e. through the
 *    store's tenant transaction (SET LOCAL ROLE ai_negoce_app + app.organization_id),
 *    so row-level security applies to every statement.
 * 2. The worker has to know WHICH organizations exist: that enumeration is
 *    cross-tenant by nature. It is reduced to organization ids read from the
 *    `organizations` registry, and it also runs as the restricted role
 *    `ai_negoce_app` (migration 002 grants it SELECT on that registry, which has
 *    no tenant payload). No tenant table is read outside a tenant transaction and
 *    nothing here needs the login role's privileges or a BYPASSRLS path.
 */
import type { AgenticWorkspace } from "./workspace.js"

export const RESTRICTED_ROLE = "ai_negoce_app"

type WorkerClient = {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount?: number | null }>
  release(): void
}
export type WorkerPool = { connect(): Promise<WorkerClient> }

/** Runs one read-only statement as the restricted role, in its own transaction. */
async function restrictedRead<T>(pool: WorkerPool, text: string, values: unknown[]): Promise<T[]> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN READ ONLY")
    await client.query("SET LOCAL ROLE " + RESTRICTED_ROLE)
    const result = await client.query(text, values)
    await client.query("COMMIT")
    return result.rows as T[]
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/**
 * The only cross-tenant read of the worker: ids of active organizations.
 * Whether an organization has an Agentic workspace is checked afterwards,
 * inside that organization's own tenant transaction.
 */
export async function listActiveOrganizationIds(pool: WorkerPool, limit = 10000): Promise<string[]> {
  const rows = await restrictedRead<{ id: string }>(pool,
    "SELECT id FROM organizations WHERE status='active' ORDER BY id LIMIT $1", [limit])
  return rows.map((row) => row.id)
}

/** Demo relays are only allowed for an active organization explicitly flagged synthetic. */
export async function isActiveSyntheticOrganization(pool: WorkerPool, organizationId: string): Promise<boolean> {
  const rows = await restrictedRead<{ id: string }>(pool,
    "SELECT id FROM organizations WHERE id=$1 AND status='active' AND is_synthetic=true LIMIT 1", [organizationId])
  return rows.length === 1
}

export type TenantMaintenanceResult = {
  organizations: number; withWorkspace: number; dueNotifications: number; prunedMessages: number; failures: string[]
}

/**
 * Per-organization work. Every call goes through `AgenticWorkspace`, hence the
 * tenant transaction. Organizations without a workspace are skipped BEFORE any
 * write, otherwise the upsert in scanDue/pruneChat would create empty rows.
 */
export async function runTenantMaintenance(input: {
  workspace: Pick<AgenticWorkspace, "hasWorkspace" | "scanDue" | "pruneChat">
  organizationIds: string[]
  at?: string
  /** null = retention is not run in this cycle. */
  retentionDays: number | null
  onError?: (organizationId: string, job: "due" | "retention", error: unknown) => void
}): Promise<TenantMaintenanceResult> {
  const at = input.at ?? new Date().toISOString()
  const result: TenantMaintenanceResult = {
    organizations: input.organizationIds.length, withWorkspace: 0, dueNotifications: 0, prunedMessages: 0, failures: [],
  }
  for (const id of input.organizationIds) {
    let present = false
    try { present = await input.workspace.hasWorkspace(id) }
    catch (error) { result.failures.push(id); input.onError?.(id, "due", error); continue }
    if (!present) continue
    result.withWorkspace++
    try { result.dueNotifications += await input.workspace.scanDue(id, at) }
    catch (error) { result.failures.push(id); input.onError?.(id, "due", error) }
    if (input.retentionDays === null) continue
    try { result.prunedMessages += await input.workspace.pruneChat(id, at, input.retentionDays) }
    catch (error) { result.failures.push(id); input.onError?.(id, "retention", error) }
  }
  return result
}
