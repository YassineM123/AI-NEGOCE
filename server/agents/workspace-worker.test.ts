import fs from "node:fs"
import { describe, expect, it } from "vitest"
import { MemoryStore } from "../store.js"
import { AgenticWorkspace } from "./workspace.js"
import {
  isActiveSyntheticOrganization, listActiveOrganizationIds, runTenantMaintenance, type WorkerPool,
} from "./workspace-worker-core.js"

/** Records every statement, in order, the way a pg Pool would receive them. */
function recordingPool(rows: unknown[], failOn?: string) {
  const statements: string[] = []
  const values: unknown[][] = []
  let released = 0
  const pool: WorkerPool = {
    async connect() {
      return {
        async query(text: string, params: unknown[] = []) {
          statements.push(text); values.push(params)
          if (failOn && text.includes(failOn)) throw new Error("permission denied")
          return { rows: text.startsWith("SELECT") ? rows : [] }
        },
        release() { released++ },
      }
    },
  }
  return { pool, statements, values, released: () => released }
}

describe("SEC-01 — Agentic worker never reads tenant data outside the restricted role", () => {
  it("enumerates organization ids only, as ai_negoce_app, in a read-only transaction", async () => {
    const db = recordingPool([{ id: "org-a" }, { id: "org-b" }])
    expect(await listActiveOrganizationIds(db.pool)).toEqual(["org-a", "org-b"])
    expect(db.statements).toEqual([
      "BEGIN READ ONLY",
      "SET LOCAL ROLE ai_negoce_app",
      "SELECT id FROM organizations WHERE status='active' ORDER BY id LIMIT $1",
      "COMMIT",
    ])
    expect(db.values[2]).toEqual([10000])
    // No tenant table is joined in the cross-tenant enumeration.
    expect(db.statements.join(" ")).not.toMatch(/agentic_workspaces|payload|audit_logs|documents/)
    expect(db.released()).toBe(1)
  })
  it("checks the synthetic sandbox flag as the restricted role too", async () => {
    const yes = recordingPool([{ id: "demo-fictive" }])
    expect(await isActiveSyntheticOrganization(yes.pool, "demo-fictive")).toBe(true)
    expect(yes.statements.slice(0, 2)).toEqual(["BEGIN READ ONLY", "SET LOCAL ROLE ai_negoce_app"])
    expect(yes.values[2]).toEqual(["demo-fictive"])
    expect(await isActiveSyntheticOrganization(recordingPool([]).pool, "real-client")).toBe(false)
  })
  it("rolls back and releases the connection when the restricted role is refused", async () => {
    const db = recordingPool([], "SET LOCAL ROLE")
    await expect(listActiveOrganizationIds(db.pool)).rejects.toThrow("permission denied")
    expect(db.statements).toEqual(["BEGIN READ ONLY", "SET LOCAL ROLE ai_negoce_app", "ROLLBACK"])
    expect(db.released()).toBe(1)
  })
  it("runs per-organization work through the workspace only and never creates an empty workspace", async () => {
    const store = new MemoryStore()
    const workspace = new AgenticWorkspace(store)
    const admin = { id: "author", role: "admin", agencies: ["*"] }
    await workspace.createMission("org-with-work", admin, {
      agency: "Sfax", agent: "supply_chain_intelligence", title: "Contrôler la rupture de stock",
      objective: "Examiner les seuils de produits et le risque opérationnel", dueAt: "2025-11-01T10:00:00.000Z",
    })
    expect(await workspace.hasWorkspace("org-with-work")).toBe(true)
    expect(await workspace.hasWorkspace("org-empty")).toBe(false)
    const first = await runTenantMaintenance({
      workspace, organizationIds: ["org-empty", "org-with-work"], at: "2026-11-21T10:00:00.000Z", retentionDays: 90,
    })
    expect(first).toEqual({ organizations: 2, withWorkspace: 1, dueNotifications: 1, prunedMessages: 0, failures: [] })
    // The skipped organization still has no workspace: no empty row was written for it.
    expect(await workspace.hasWorkspace("org-empty")).toBe(false)
    // Idempotent per calendar day, and tenant-isolated.
    const second = await runTenantMaintenance({
      workspace, organizationIds: ["org-empty", "org-with-work"], at: "2026-11-21T11:00:00.000Z", retentionDays: null,
    })
    expect(second.dueNotifications).toBe(0)
    expect(await workspace.listNotifications("org-empty", admin)).toEqual([])
    expect((await workspace.listNotifications("org-with-work", admin)).filter((n) => n.kind === "due")).toHaveLength(1)
  })
  it("one failing organization does not stop the others", async () => {
    const calls: string[] = []
    const workspace = {
      hasWorkspace: async () => true,
      scanDue: async (id: string) => { calls.push(id); if (id === "org-broken") throw new Error("boom"); return 2 },
      pruneChat: async () => 0,
    }
    const errors: string[] = []
    const result = await runTenantMaintenance({
      workspace, organizationIds: ["org-broken", "org-ok"], retentionDays: null,
      onError: (id, job) => errors.push(id + ":" + job),
    })
    expect(calls).toEqual(["org-broken", "org-ok"])
    expect(result.dueNotifications).toBe(2)
    expect(result.failures).toEqual(["org-broken"])
    expect(errors).toEqual(["org-broken:due"])
  })
  it("the worker entry point issues no SQL of its own", () => {
    const source = fs.readFileSync(new URL("./workspace-worker.ts", import.meta.url), "utf8")
    // Every statement lives in workspace-worker-core.ts (restricted role) or behind the store.
    expect(source).not.toMatch(/\.query\(/)
    expect(source).not.toMatch(/\bSELECT\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b/)
    expect(source).toContain("listActiveOrganizationIds(registryPool)")
    expect(source).toContain("isActiveSyntheticOrganization(registryPool,sandboxOrg)")
  })
})
