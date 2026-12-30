// Which entries of the interface a signed-in profile can use (audit UX-05). The platform
// context publishes the role, the agencies and three permissions; the routes of the Agentic
// workspace are guarded by role. This table mirrors those guards conservatively so that a
// profile is not offered a page that can only answer "accès refusé".
//
// It is a convenience of the interface, never a control: the server remains the only authority
// and still answers 403 to a request this table would have let through, or hidden.
// Pure module: no React, no network.

export type AccessContext = { role: string; agencies: "*" | readonly string[]; permissions: readonly string[] }
export type AgentKey = "revenue" | "finance" | "supply" | "strategy" | "director"

const REVIEWERS: readonly string[] = ["admin", "manager"]
const hasAllAgencies = (ctx: AccessContext) => ctx.agencies === "*" || ctx.agencies.includes("*")

/** Administrator of the whole organisation: the only profile the administration routes accept. */
export const isGlobalAdmin = (ctx: AccessContext | null): boolean => Boolean(ctx && ctx.role === "admin" && hasAllAgencies(ctx))

/** Approvals, proactive signals and the action centre are read by administrators and managers only. */
export const canReview = (ctx: AccessContext | null): boolean => Boolean(ctx && REVIEWERS.includes(ctx.role))

/**
 * The specialists a role may consult: administrators and managers all of them, a commercial
 * profile Revenue Growth only, an accountant Financial Strategy only. The AI Director
 * coordinates the four and is reserved to the reviewers.
 */
export function agentAllowed(agent: AgentKey, ctx: AccessContext | null): boolean {
  if (!ctx) return true
  if (REVIEWERS.includes(ctx.role)) return true
  if (agent === "revenue") return ctx.role === "commercial" && ctx.permissions.includes("agentic.read")
  if (agent === "finance") return ctx.role === "accountant"
  return false
}

/**
 * True when the page is worth offering to this profile. Without a context (no session, or the
 * rights are still being read) nothing is hidden: the disconnected demo shows every entry.
 * An unknown role only gets the pages open to every signed-in profile.
 */
export function pageAllowed(page: string, ctx: AccessContext | null): boolean {
  if (!ctx) return true
  switch (page) {
    case "actions":
    case "director":
    case "decisions":
      return canReview(ctx)
    case "administration":
    case "audit":
      return isGlobalAdmin(ctx)
    case "reports":
      return ctx.permissions.includes("analytics.bi.read")
    default:
      return true
  }
}
