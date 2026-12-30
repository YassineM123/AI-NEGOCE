import { describe, expect, it } from "vitest"
import { APP_ROLE, decideConnectionRole, decideUnreadableRole, readConnectionRole, type ConnectionRole } from "./db-role-check.js"

const restricted: ConnectionRole = { currentUser: "ai_negoce_login", superuser: false, bypassRls: false, memberOfAppRole: true }

describe("SEC-01 connection role decision", () => {
  it("starts silently with a restricted member of the application role", () => {
    for (const env of ["production", "development", "test", undefined])
      expect(decideConnectionRole(restricted, env)).toEqual({ start: true, message: null })
  })

  it("refuses a superuser in production and names the role", () => {
    const decision = decideConnectionRole({ ...restricted, currentUser: "postgres", superuser: true }, "production")
    expect(decision.start).toBe(false)
    expect(decision.message).toContain('"postgres"')
    expect(decision.message).toContain("has SUPERUSER:")
    expect(decision.message).not.toContain("has BYPASSRLS")
    expect(decision.message).toContain("Refusing to start")
  })

  it("refuses BYPASSRLS in production even without superuser", () => {
    const decision = decideConnectionRole({ ...restricted, bypassRls: true }, "production")
    expect(decision.start).toBe(false)
    expect(decision.message).toContain("has BYPASSRLS:")
    expect(decision.message).not.toContain("has SUPERUSER")
  })

  it("reports both privileges when both are set", () => {
    const decision = decideConnectionRole({ ...restricted, superuser: true, bypassRls: true }, "production")
    expect(decision.start).toBe(false)
    expect(decision.message).toContain("has SUPERUSER and BYPASSRLS:")
  })

  it("only warns outside production, so the local sandbox keeps starting", () => {
    for (const env of ["development", "test", undefined]) {
      const decision = decideConnectionRole({ ...restricted, superuser: true, bypassRls: true }, env)
      expect(decision.start).toBe(true)
      expect(decision.message).toContain("Tolerated outside production only")
    }
  })

  it("refuses in production a role that cannot switch to the application role", () => {
    const decision = decideConnectionRole({ ...restricted, memberOfAppRole: false }, "production")
    expect(decision.start).toBe(false)
    expect(decision.message).toContain(`GRANT ${APP_ROLE}`)
    expect(decideConnectionRole({ ...restricted, memberOfAppRole: false }, "development").start).toBe(true)
  })

  it("warns, without refusing, when migrations have not created the application role", () => {
    const decision = decideConnectionRole({ ...restricted, memberOfAppRole: null }, "production")
    expect(decision.start).toBe(true)
    expect(decision.message).toContain("migrations have not been applied")
  })

  it("fails closed in production when the role cannot be read", () => {
    expect(decideUnreadableRole("ECONNREFUSED", "production")).toMatchObject({ start: false })
    expect(decideUnreadableRole("ECONNREFUSED", "development")).toMatchObject({ start: true })
    expect(decideUnreadableRole("ECONNREFUSED", "production").message).toContain("ECONNREFUSED")
  })
})

describe("SEC-01 connection role read", () => {
  const stub = (rows: unknown[]) => {
    const seen: string[] = []
    return { seen, query: async (text: string) => { seen.push(text); return { rows } } }
  }

  it("maps the catalog row and asks for rolsuper and rolbypassrls of current_user", async () => {
    const db = stub([{ currentUser: "ai_negoce", superuser: true, bypassRls: true, memberOfAppRole: true }])
    await expect(readConnectionRole(db)).resolves.toEqual({ currentUser: "ai_negoce", superuser: true, bypassRls: true, memberOfAppRole: true })
    expect(db.seen).toHaveLength(1)
    expect(db.seen[0]).toMatch(/current_user/)
    expect(db.seen[0]).toMatch(/rolsuper/)
    expect(db.seen[0]).toMatch(/rolbypassrls/)
    expect(db.seen[0]).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT|SET)\b/)
  })

  it("keeps a missing application role as null, not as false", async () => {
    const role = await readConnectionRole(stub([{ currentUser: "ai_negoce_login", superuser: false, bypassRls: false, memberOfAppRole: null }]))
    expect(role.memberOfAppRole).toBeNull()
    expect(decideConnectionRole(role, "production").start).toBe(true)
  })

  it("rejects an empty or malformed answer instead of assuming a safe role", async () => {
    await expect(readConnectionRole(stub([]))).rejects.toThrow(/no row/)
    await expect(readConnectionRole(stub([{ currentUser: "x", superuser: "f", bypassRls: false }]))).rejects.toThrow(/no row/)
  })
})
