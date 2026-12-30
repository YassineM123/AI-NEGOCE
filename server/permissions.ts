import type { NextFunction, Request, Response } from "express"
import type { Role } from "./auth.js"

/** Smart OCR permissions, checked on the server for every protected route. */
export type Permission =
  | "analytics.bi.read"
  | "analytics.ds.read"
  | "agentic.read"
  | "bi.sales.read"
  | "bi.inventory.read"
  | "bi.profitability.read"
  | "bi.purchasing.read"
  | "bi.finance.read"
  | "documents.read"
  | "documents.upload"
  | "invoice.correct"
  | "invoice.approve"
  | "mapping.approve"
  | "erp.integrate"
  | "settings.manage"

// documents.* and invoice.approve reproduce the role checks the routes had before.
// invoice.correct and erp.integrate guard the correction and sandbox-integration routes;
// mapping.approve is not used by any route yet. Their assignment is a least-privilege
// default NOT yet validated by the business. settings.manage
// (organization financial rules) is reserved to administrators.
//
// bi.*.read guard the detailed BI 360 modules (/api/v1/bi/360/*) by business domain. The
// aggregated views shared by every role (cockpit, diagnostics, forecasting, alerts and the
// analytics overview) stay behind analytics.bi.read. A salesperson reads sales and stock, but
// not margins by product/customer (profitability), supplier conditions (purchasing) or the
// aged balances and cash position (finance). This mirrors the Agentic specialists, where
// Financial Strategy is closed to the commercial role. NOT yet validated by the business.
const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  admin: [
    "analytics.bi.read",
    "analytics.ds.read",
    "agentic.read",
    "bi.sales.read",
    "bi.inventory.read",
    "bi.profitability.read",
    "bi.purchasing.read",
    "bi.finance.read",
    "documents.read",
    "documents.upload",
    "invoice.correct",
    "invoice.approve",
    "mapping.approve",
    "erp.integrate",
    "settings.manage",
  ],
  accountant: [
    "analytics.bi.read", "analytics.ds.read",
    "bi.sales.read", "bi.inventory.read", "bi.profitability.read", "bi.purchasing.read", "bi.finance.read",
    "documents.read", "documents.upload", "invoice.correct", "invoice.approve",
  ],
  manager: [
    "analytics.bi.read", "analytics.ds.read", "agentic.read",
    "bi.sales.read", "bi.inventory.read", "bi.profitability.read", "bi.purchasing.read", "bi.finance.read",
    "documents.read", "documents.upload", "invoice.correct",
  ],
  commercial: ["analytics.bi.read", "agentic.read", "bi.sales.read", "bi.inventory.read"],
}

/** Permission required to read each BI 360 module; also drives the export of that module. */
export const BI_MODULE_PERMISSION = {
  cockpit: "analytics.bi.read",
  sales: "bi.sales.read",
  profitability: "bi.profitability.read",
  purchases: "bi.purchasing.read",
  inventory: "bi.inventory.read",
  finance: "bi.finance.read",
} as const satisfies Record<string, Permission>
export type BiModule = keyof typeof BI_MODULE_PERMISSION

export const permissionsForRole = (role: Role | undefined): readonly Permission[] =>
  role ? ROLE_PERMISSIONS[role] ?? [] : []

export const hasPermission = (role: Role | undefined, permission: Permission) =>
  permissionsForRole(role).includes(permission)

export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction) =>
    hasPermission(req.principal?.role, permission)
      ? next()
      : res.status(403).json({
          error: { code: "FORBIDDEN", message: "Action non autorisée" },
        })
}
