import { importPurchase, missingFieldsForPurchase, purchaseSubmission } from "./ocr-purchases.js"
import express from "express"
import cors from "cors"
import helmet from "helmet"
import rateLimit, { MemoryStore as RateLimitMemoryStore, ipKeyGenerator, type Options as RateLimitOptions } from "express-rate-limit"
import multer from "multer"
import crypto from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import {AsyncLocalStorage} from "node:async_hooks"
import {readAnalyticalDataset} from "./analytics-database.js"
import fs from "node:fs/promises"
import path from "node:path"
import pino from "pino"
import pinoHttp from "pino-http"
import { z } from "zod"
import {
  DEV_IDENTITIES,
  DEV_ORGANIZATIONS,
  createAuth,
  devIdentity,
  localOnly,
  requireRoles,
  scopedAgencies,
} from "./auth.js"
import { BI_MODULE_PERMISSION, hasPermission, permissionsForRole, requirePermission, type BiModule, type Permission } from "./permissions.js"
import { buildAnalyticsOverview, buildPlatformContext } from "./analytics-platform.js"
import { loadExtractedDemo, type ExtractQuality } from "./demo-database.js"
import { loadConfig, type AppConfig } from "./config.js"
import {
  defaultDataset,
  groundedAnswer,
  overview,
  type Dataset,
} from "./services.js"
import { processConversationalQuery } from "./copilot-engine.js"
import { analyzeRevenueGrowth } from "./agents/revenue-growth.js"
import { analyzeFinancialStrategy } from "./agents/financial-strategy.js"
import { analyzeSupplyChain } from "./agents/supply-chain.js"
import { analyzeBusinessStrategy } from "./agents/business-strategy.js"
import { investigateWithDirector, DIRECTOR_AGENTS } from "./agents/ai-director.js"
import { registerReportingRoutes } from "./reporting/api.js"
import { registerAgenticWorkspaceRoutes } from "./agents/workspace-api.js"
import {decisionSimulationSchema,simulateDecision} from "./agents/explainable-scenarios.js"
import { createLlmProvider, type LlmProvider } from "./llm/index.js"
import { validateInvoice, type InvoiceInput } from "./invoice-validation.js"
import {
  DEMO_FINANCIAL_RULES,
  financialRulesSchema,
  rulesUsable,
} from "./financial-rules.js"
import {
  DisabledOcrProvider,
  LocalExtractionProvider,
  HttpOcrProvider,
  type OcrProvider,
} from "./ocr.js"
import {
  MemoryStore,
  PostgresStore,
  RevisionConflictError,
  type Organization,
  type Store,
  type StoredFinancialRules,
} from "./store.js"
import type { Extraction } from "./ocr.js"
import { applyCorrections, CorrectionError, correctionRequestSchema } from "./ocr-corrections.js"
import { UnconfiguredErpAdapter, type ErpAdapter } from "./erp.js"
import { ErpDatabase } from "./erp-db.js"
import { managementPage } from "./erp-pages.js"
import { bi360, datasetFrom } from "./erp-bi.js"
import {
  computeExecutiveCockpit,
  computeSalesIntelligence,
  computeProfitability,
  computePurchases,
  computeInventory,
  computeFinance,
  computeDiagnostics,
  computeAlerts,
  acknowledgeAlert,
  computeForecasting,
  generateExportReport,
  EXPORT_MODULES,
} from "./bi/index.js"
import {
  ErpError,
  createPayment,
  createPurchaseOrder,
  createSalesInvoice,
  createStockMovement,
  idempotentWrite,
  lookups,
  paymentInput,
  purchaseOrderInput,
  receivePurchaseOrder,
  salesInvoiceInput,
  stockMovementInput,
} from "./erp-writes.js"
import type { AgencyScope } from "./auth.js"

export type Dependencies = {
  config: AppConfig
  store: Store
  ocr: OcrProvider
  erp: ErpAdapter
  /** BI/Copilot data source; defaults to the declared local test fixture */
  data?: Dataset
  /** Provenance/coverage report, available only to the sandbox admin in extract mode. */
  demoQuality?: ExtractQuality
  /** Local ERP database (SQLite) behind the dashboard; null when not built */
  erpDb?: ErpDatabase | null
  /** Log destination; stdout when absent (tests inject one to inspect the output) */
  logDestination?: pino.DestinationStream
  /** LLM provider for conversational query reasoning */
  llm?: LlmProvider
}
export function defaultDependencies(env = process.env): Dependencies {
  const config = loadConfig(env)
  const extracted = config.DEMO_DATA_SOURCE === "extractions" ? loadExtractedDemo() : null
  return {
    data: extracted?.dataset,
    demoQuality: extracted?.quality,
    config,
    store: config.DATABASE_URL
      ? new PostgresStore(config.DATABASE_URL)
      : new MemoryStore(),
    ocr:
      config.OCR_PROVIDER === "http"
        ? new HttpOcrProvider(config.OCR_ENDPOINT!, config.OCR_API_KEY!)
        : config.OCR_PROVIDER === "local"
          ? new LocalExtractionProvider()
          : new DisabledOcrProvider(),
    erp: new UnconfiguredErpAdapter(),
    erpDb: ErpDatabase.open(),
    llm: createLlmProvider(env),
  }
}

export function createApp(deps = defaultDependencies()) {
  const { config, store, ocr, erp } = deps
  // Defence in depth with erpGuard: the synthetic SQLite sandbox is not a dependency of a
  // production process, even when the file exists on the host.
  if (config.NODE_ENV === "production" && deps.erpDb) deps = { ...deps, erpDb: null }
  // BI, DS and Agentic share one authorized snapshot for each HTTP request.
  const analyticsContext=new AsyncLocalStorage<Dataset>()
  const data=()=>analyticsContext.getStore()??
    deps.data??(deps.erpDb?datasetFrom(deps.erpDb):defaultDataset())
  const isRealDate = (d: string) => {
    const t = Date.parse(`${d}T00:00:00Z`)
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d
  }
  const isoDate = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isRealDate, "Date invalide")
  // The one period contract of every analytical route (analytics, BI 360, Copilot filters):
  // real calendar dates, and a start that does not follow the end. An inverted range is a
  // 400, never a silent fallback to another period.
  const periodSchema = z
    .object({ from: isoDate.optional(), to: isoDate.optional() })
    .refine((p) => !p.from || !p.to || p.from <= p.to, "Période invalide")
  /** Agency names present in a dataset (fact rows and master data), cached per snapshot. */
  const datasetAgencyCache = new WeakMap<Dataset, Set<string>>()
  const datasetAgencies = (dataset: Dataset) => {
    let names = datasetAgencyCache.get(dataset)
    if (!names) {
      names = new Set<string>()
      for (const rows of [dataset.sales, dataset.receivables, dataset.inventory, dataset.collections,
        dataset.supplierDocuments, dataset.stockMovements, dataset.procurementLines, dataset.customerProfiles])
        for (const row of rows ?? []) names.add(row.agency)
      datasetAgencyCache.set(dataset, names)
    }
    return names
  }
  const uuid = z.string().uuid()
  const uploadDir = path.resolve(config.UPLOAD_DIR)
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  })
  const allowed = new Map([
    ["application/pdf", "%PDF-"],
    ["image/png", "\u0089PNG"],
    ["image/jpeg", "\u00ff\u00d8\u00ff"],
  ])
  const logger = pino(
    {
      level: process.env.LOG_LEVEL || "info",
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        'res.headers["set-cookie"]',
        "req.body",
        "res.body",
      ],
    },
    deps.logDestination,
  )
  const app = express()
  app.disable("x-powered-by")
  // Client address: the socket peer unless a reverse proxy chain is declared (TRUST_PROXY hops).
  if (config.TRUST_PROXY > 0) app.set("trust proxy", config.TRUST_PROXY)
  app.use(helmet({ contentSecurityPolicy: false }))
  app.use(
    cors({
      origin: config.FRONTEND_ORIGIN,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
    }),
  )
  app.use(express.json({ limit: "256kb" }))
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id =
          typeof req.headers["x-request-id"] === "string"
            ? req.headers["x-request-id"].slice(0, 100)
            : crypto.randomUUID()
        res.setHeader("x-request-id", id)
        return id
      },
    }),
  )
  // Rate limiting. A caller is its authenticated identity when there is one, its address
  // otherwise: colleagues behind one proxy or NAT address no longer share a single budget.
  const addressKey = (req: express.Request) => `ip:${ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? "unknown")}`
  const callerKey = (req: express.Request) =>
    req.principal ? `user:${req.principal.organizationId}|${req.principal.id}` : addressKey(req)
  const limiter = (limit: number, options: Partial<RateLimitOptions> = {}) =>
    rateLimit({
      windowMs: 60_000,
      limit,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: callerKey,
      handler: (_req, res) =>
        res.status(429).json({
          error: { code: "RATE_LIMITED", message: "Trop de requêtes : réessayez dans une minute" },
        }),
      ...options,
    })
  // 1. Before authentication, every request is charged to its address: public probes, refused
  //    tokens and development sessions stay bounded per client.
  const anonymousBudget = new RateLimitMemoryStore()
  app.use("/api/", limiter(config.RATE_LIMIT_PER_MINUTE, { keyGenerator: addressKey, store: anonymousBudget }))
  // 2. Once the token is verified (see below), that charge is refunded and the request is
  //    counted against the identity instead.
  const identityLimiter = limiter(config.RATE_LIMIT_PER_MINUTE)
  const chargeIdentity: express.RequestHandler = (req, res, next) => {
    void anonymousBudget.decrement(addressKey(req))
    return identityLimiter(req, res, next)
  }
  // 3. Expensive routes have their own, stricter budget per identity.
  const uploadLimiter = limiter(config.RATE_LIMIT_UPLOAD_PER_MINUTE)
  const copilotLimiter = limiter(config.RATE_LIMIT_COPILOT_PER_MINUTE)
  app.get("/api/v1/livez", (_req, res) => res.json({ status: "ok" }))
  app.get("/api/v1/readyz", async (_req, res) => {
    const database = await store.health()
    const erpReady = await erp.health()
    const ready = database && (config.NODE_ENV !== "production" || erpReady)
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      dependencies: { database, erp: erpReady, ocr: ocr.name !== "disabled" },
    })
  })
  const auth = createAuth(config)
  // Development organizations are created on first use (local-dev only, synthetic data).
  let devOrganizations: Promise<void> | null = null
  const ensureDevOrganizations = () =>
    auth.mode !== "local-dev"
      ? Promise.resolve()
      : (devOrganizations ??= Promise.all(
          DEV_ORGANIZATIONS.map(async (o) => {
            await store.ensureOrganization({ ...o })
            // Demonstration rules, unverified: usable only because these organizations are synthetic.
            const { verified: _v, verifiedBy: _b, verifiedAt: _a, ...rules } = DEMO_FINANCIAL_RULES
            await store.forTenant(o.id).ensureFinancialRules(rules)
          }),
        )
          .then(() => undefined)
          .catch((error) => {
            devOrganizations = null
            throw error
          }))
  if (auth.mode === "local-dev") {
    // Development identities exist only on this machine: no remote client, no proxy.
    app.use("/api/v1", localOnly())
    app.post("/api/v1/auth/dev-session", async (req, res) => {
      // JSON only: a cross-site form post cannot reach this endpoint without a CORS preflight.
      if (!req.is("application/json"))
        return res.status(415).json({
          error: { code: "UNSUPPORTED_MEDIA_TYPE", message: "Corps JSON requis" },
        })
      const parsed = z.object({ identity: z.string().max(40) }).safeParse(req.body)
      const principal = parsed.success ? devIdentity(parsed.data.identity) : undefined
      if (!parsed.success || !principal)
        return res.status(400).json({
          error: {
            code: "UNKNOWN_IDENTITY",
            message: "Identité de développement inconnue",
            details: { available: Object.keys(DEV_IDENTITIES) },
          },
        })
      await ensureDevOrganizations()
      const session = auth.issueDevToken(parsed.data.identity)
      await store.forTenant(principal.organizationId).audit({
        actorId: principal.id,
        action: "auth.dev_session.issued",
        resourceType: "auth",
        resourceId: parsed.data.identity,
      })
      res.setHeader("Cache-Control", "no-store")
      return res.status(201).json({ ...session, principal })
    })
  }
  app.use("/api/v1", auth.middleware)
  app.use("/api/v1", chargeIdentity)
  // Tenant resolution: the organization comes only from the verified principal, and it must
  // exist and be active. Cached for 30 s, so a suspension takes effect within that delay.
  const organizations = new Map<string, { org: Organization | undefined; at: number }>()
  const recordedUsers = new Map<string, number>()
  app.use("/api/v1", async (req, res, next) => {
    try {
      await ensureDevOrganizations()
      const id = req.principal!.organizationId
      let hit = organizations.get(id)
      if (!hit || Date.now() - hit.at > 30_000) {
        hit = { org: await store.getOrganization(id), at: Date.now() }
        organizations.set(id, hit)
      }
      if (!hit.org || hit.org.status !== "active")
        return res.status(403).json({
          error: { code: "ORGANIZATION_INACTIVE", message: "Organisation inconnue ou inactive" },
        })
      res.locals.organization = hit.org
      // Keep the users table current (refreshed at most every 10 minutes per user/role/scope).
      const p = req.principal!
      const key = `${id}|${p.id}|${p.role}|${p.agencies.join(",")}`
      const seen = recordedUsers.get(key)
      if (!seen || Date.now() - seen > 600_000) {
        await store.forTenant(id).recordUser({ id: p.id, displayName: p.name, role: p.role, agencies: p.agencies })
        recordedUsers.set(key, Date.now())
      }
      return next()
    } catch (error) {
      return next(error)
    }
  })
  /** Store confined to the caller's organization. */
  const tenant = (req: express.Request) => store.forTenant(req.principal!.organizationId)
  /**
   * Agency filter of an analytical request. Sends the refusal itself and returns null:
   * 403 AGENCY_FORBIDDEN outside the caller's scope, 404 AGENCY_NOT_FOUND for a name the data
   * source does not hold (filtering on nothing used to answer 200 with zeros, which reads as
   * a real figure). The scope check comes first, so a restricted user cannot probe names.
   */
  const agencyFilter = (
    req: express.Request,
    res: express.Response,
    requested: string | undefined,
    known: () => Set<string>,
  ): AgencyScope | null => {
    const wanted = requested || "all"
    const scope = scopedAgencies(req, wanted)
    if (scope === null) {
      res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Agence hors périmètre" } })
      return null
    }
    if (wanted !== "all" && !known().has(wanted)) {
      res.status(404).json({
        error: { code: "AGENCY_NOT_FOUND", message: "Agence inconnue dans la source de données" },
      })
      return null
    }
    return scope
  }
  /** Agencies of the local ERP sandbox (routes behind erpGuard only). */
  const erpAgencies = () => new Set(deps.erpDb!.agencies().map((agency) => agency.name))
  /**
   * Agencies known to the dataset of this request. When that dataset is derived from the
   * SQLite sandbox, its agency master counts too: an agency without any movement yet is known
   * and legitimately empty, not "unknown".
   */
  const sourceAgencies = (dataset: Dataset) => {
    const names = datasetAgencies(dataset)
    return deps.erpDb && !deps.data && !analyticsContext.getStore()
      ? new Set([...names, ...erpAgencies()])
      : names
  }
  const hasBlockingIssues = (issues: Array<{ severity: "blocking" | "warning" }>) =>
    issues.some((issue) => issue.severity === "blocking")

  /** Validation findings are intentionally split into blockers and review remarks.
   * Supplier and line recognition can be completed during the human matching step, so an
   * OCR miss there is visible but does not prevent approval. Financial inconsistencies,
   * missing invoice identity/totals, and unusable rules remain blocking.
   */
  const approvalIssues = async (req: express.Request, res: express.Response, extraction: Extraction | undefined) => {
    const stored = await tenant(req).getFinancialRules()
    const blocking = (code: string, message: string, field?: string) => [{ code, severity: "blocking" as const, message, ...(field ? { field } : {}) }]
    if (!extraction) return { stored, issues: blocking("EXTRACTION_MISSING", "Aucune extraction disponible") }
    const reviewableMissing = new Set(["supplier", "lines"])
    const missingIssues = extraction.missingFields.map((field: string) => ({
      code: "FIELD_MISSING",
      severity: reviewableMissing.has(field) ? "warning" as const : "blocking" as const,
      message: reviewableMissing.has(field)
        ? `Champ non reconnu par l’OCR : ${field}. À vérifier lors du rapprochement.`
        : `Champ indispensable absent : ${field}`,
      field,
    }))
    if (hasBlockingIssues(missingIssues)) return { stored, issues: missingIssues }
    const ruleState = rulesUsable(stored?.rules, res.locals.organization as Organization)
    if (!ruleState.ok) return { stored, issues: [...missingIssues, ...blocking(ruleState.code, ruleState.message)] }
    const fields = extraction.fields as InvoiceInput & { supplier?: string }
    let validationIssues = validateInvoice({ ...fields, supplierId: fields.supplierId ?? fields.supplier }, { rules: stored!.rules })
    if (extraction.missingFields.includes("supplier"))
      validationIssues = validationIssues.filter((issue) => issue.code !== "MISSING_SUPPLIER")
    if (extraction.missingFields.includes("lines"))
      validationIssues = validationIssues.filter((issue) => !["HT_MISMATCH", "VAT_MISMATCH"].includes(issue.code))
    return { stored, issues: [...missingIssues, ...validationIssues] }
  }
  /** Maker/checker: the user who uploaded a document is never the one who approves it. */
  const isOwnDocument = (req: express.Request, doc: { ownerId: string }) => doc.ownerId === req.principal!.id
  /** Same rule for whoever typed values into the extraction being approved. */
  const hasCorrected = (req: express.Request, extraction: Pick<Extraction, "corrections"> | null | undefined) =>
    extraction?.corrections?.some((correction) => correction.correctedBy === req.principal!.id) ?? false
  const documentCapabilities = (req: express.Request, doc: { ownerId: string }, status: string, extraction: Pick<Extraction, "missingFields" | "corrections"> | null | undefined, approvable: boolean) => ({
    canCorrect: status === "needs_review" && hasPermission(req.principal?.role, "invoice.correct"),
    canApprove: status === "needs_review" && approvable && hasPermission(req.principal?.role, "invoice.approve") && !isOwnDocument(req, doc) && !hasCorrected(req, extraction),
    canReject: status === "needs_review" && hasPermission(req.principal?.role, "invoice.approve"),
    canReopen: ["approved", "rejected", "failed"].includes(status) && hasPermission(req.principal?.role, "invoice.correct"),
    canRetry: (status === "failed" || status === "needs_review") && hasPermission(req.principal?.role, "documents.upload"),
    canIntegrate: status === "approved" && !(extraction?.missingFields ?? []).some((field) => ["invoiceNumber", "invoiceDate", "currency", "lines", "totals"].includes(field)) && hasPermission(req.principal?.role, "erp.integrate") && sandboxTenant(req) && !!deps.erpDb,
  })
  app.get("/api/v1/me", async (req, res) => {
    const org = res.locals.organization as Organization
    // What the screens are really reading, so the UI never implies a production ERP link.
    const erpStatus = !erp.production ? "not_configured" : (await erp.health().catch(() => false)) ? "available" : "unavailable"
    const dataSource =
      req.principal!.organizationId === config.ERP_SANDBOX_ORGANIZATION && config.NODE_ENV !== "production"
        ? {
            kind: "sandbox" as const,
            label: deps.erpDb
              ? "Bac à sable ERP synthétique (SQLite) — données fictives"
              : "Jeu de données de test — données fictives",
          }
        : erpStatus === "available"
          ? { kind: "erp" as const, label: `Connecteur ERP « ${erp.name} »` }
          : { kind: "none" as const, label: "Aucune source ERP connectée" }
    res.json({
      ...req.principal,
      organization: { id: org.id, name: org.name, isSynthetic: org.isSynthetic },
      authMode: auth.mode,
      dataSource,
      erpStatus,
      // The server stays the authority; this list only lets a screen hide what would be refused.
      permissions: permissionsForRole(req.principal!.role),
    })
  })
  // The SQLite ERP sandbox and the BI/Copilot fixtures hold one synthetic company: only the
  // designated sandbox organization may read or write them.
  const sandboxTenant = (req: express.Request) =>
    req.principal!.organizationId === config.ERP_SANDBOX_ORGANIZATION
  const sandboxDenied = (res: express.Response) =>
    res.status(403).json({
      error: { code: "ERP_SOURCE_UNAVAILABLE", message: "Aucune source ERP configurée pour cette organisation" },
    })
  const requireErpData:express.RequestHandler=(req,res,next)=>{
    if(config.NODE_ENV==="production"&&!erp.production){
      res.status(503).json({error:{code:"ERP_UNAVAILABLE",message:"Source ERP indisponible"}})
      return
    }
    if(!sandboxTenant(req)){sandboxDenied(res);return}
    if(config.UNIFIED_ANALYTICS_SOURCE!=="postgres"){next();return}
    const organization=res.locals.organization as Organization
    if(!organization.isSynthetic){
      res.status(403).json({error:{code:"ANALYTICS_DEMO_ONLY",message:"Source analytique réservée au tenant synthétique"}})
      return
    }
    // Fail closed: never silently substitute SQLite/CSV for a missing snapshot.
    void readAnalyticalDataset(tenant(req)).then(snapshot=>{
      if(!snapshot){
        res.status(503).json({error:{code:"ANALYTICS_NOT_SEEDED",
          message:"Dataset PostgreSQL absent. Exécuter npm run analytics:seed après les migrations."}})
        return
      }
      analyticsContext.run(snapshot.dataset,()=>next())
    }).catch(next)
  }
  registerAgenticWorkspaceRoutes(app, { store, dataset: data, llm: deps.llm, requireErpData })
  registerReportingRoutes(app, {store,dataset:data,requireErpData,llmConfigured:Boolean(deps.llm&&deps.llm.isConfigured()&&deps.llm.name!=="mock"),sandboxOrganization:config.ERP_SANDBOX_ORGANIZATION,production:config.NODE_ENV==="production"})

  // Demonstration-only what-if endpoint. Never reclassify user supplied bank/
  // supply assumptions as observed ERP facts. Read-only, agency-authorized.
  app.post(
    "/api/v1/agentic/simulations/explain",
    requirePermission("agentic.read"),
    requireErpData,
    (req,res)=>{
      const organization=res.locals.organization as Organization
      if(!organization?.isSynthetic)
        return res.status(403).json({error:{code:"SYNTHETIC_ONLY",message:"Simulation réservée au tenant fictif"}})
      const parsed=decisionSimulationSchema.safeParse(req.body)
      if(!parsed.success)
        return res.status(400).json({error:{code:"INVALID_SIMULATION",details:parsed.error.flatten()}})
      const permitted=scopedAgencies(req,parsed.data.agency)
      if(permitted===null)
        return res.status(403).json({error:{code:"AGENCY_FORBIDDEN",message:"Agence hors périmètre"}})
      if(parsed.data.from&&parsed.data.to&&parsed.data.from>parsed.data.to)
        return res.status(400).json({error:{code:"INVALID_PERIOD",message:"Période invalide : la date de début dépasse la date de fin"}})
      const context=data()
      const result=simulateDecision(parsed.data)
      res.setHeader("Cache-Control","no-store")
      return res.json({
        ...result,sourceContext:{
          source:context.metadata.source,asOf:context.metadata.asOf,
          // Explicitly NOT evidence for assumed cash or demand.
          usedForCalculations:false,
        },scope:permitted,executionMode:"read_only",modelCalls:0,
      })
    },
  )


  // Safe provenance report, never raw client identifiers. Scope remains demo tenant only.
  app.get(
    "/api/v1/demo/database/quality",
    requireRoles("admin"),
    requireErpData,
    (_req, res) => {
      if (!deps.demoQuality)
        return res.status(404).json({ error: {
          code: "DEMO_EXTRACTS_NOT_ENABLED",
          message: "Mode extraits IAINEG non actif",
        } })
      res.setHeader("Cache-Control", "no-store")
      return res.json(deps.demoQuality)
    },
  )

  app.get("/api/v1/platform/context", async (req, res) => {
    const sourceAvailable=!(config.NODE_ENV==="production"&&!erp.production)&&
      sandboxTenant(req)&&(
        config.UNIFIED_ANALYTICS_SOURCE!=="postgres"||
        Boolean(await readAnalyticalDataset(tenant(req)))
      )
    const result = buildPlatformContext({ principal: req.principal!, sourceAvailable })
    res.setHeader("Cache-Control", "no-store")
    return res.json(result)
  })

  app.get(
    "/api/v1/analytics/overview",
    requirePermission("analytics.bi.read"),
    requireErpData,
    async (req, res) => {
      const parsed = z.object({ agency: z.string().max(80).optional() }).and(periodSchema).safeParse(req.query)
      if (!parsed.success)
        return res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "Filtres invalides", details: parsed.error.flatten() },
        })
      const dataset = data()
      const scope = agencyFilter(req, res, parsed.data.agency, () => sourceAgencies(dataset))
      if (scope === null) return
      const result = buildAnalyticsOverview({
        principal: req.principal!,
        organization: res.locals.organization as Organization,
        scope,
        from: parsed.data.from,
        to: parsed.data.to,
        dataset,
        // Shared PostgreSQL demo or legacy fixtures: never claim official LAI ERP data.
        sourceKind: "sandbox",
      })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "analytics.overview.viewed",
        resourceType: "analytics",
        resourceId: result.snapshotId,
        metadata: { scope, asOf: result.snapshot.asOf },
      })
      res.setHeader("Cache-Control", "no-store")
      return res.json(result)
    },
  )
  app.get(
    "/api/v1/bi/overview",
    requirePermission("analytics.bi.read"),
    requireErpData,
    (req, res) => {
      const parsed = z
        .object({ agency: z.string().max(80).optional() })
        .and(periodSchema)
        .safeParse(req.query)
      if (!parsed.success) return res.status(400).json({
          error: {
            code: "INVALID_REQUEST",
            message: "Filtres invalides",
            details: parsed.error.flatten(),
          },
        })
      const dataset = data()
      const agencies = agencyFilter(req, res, parsed.data.agency, () => sourceAgencies(dataset))
      if (agencies === null) return
      return res.json(
        overview(
          { agencies, from: parsed.data.from, to: parsed.data.to },
          dataset,
        ),
      )
    },
  )
  app.get(
    "/api/v1/dashboard",
    requireRoles("admin", "manager", "accountant", "commercial"),
    requireErpData,
    (req, res) => {
      if (!deps.erpDb)
        return res.status(503).json({
          error: {
            code: "DATABASE_UNAVAILABLE",
            message: "Base de données absente : lancez npm run db:seed",
          },
        })
      const parsed = z
        .object({
          agency: z.string().max(80).optional(),
          period: z.enum(["month", "quarter", "year"]).default("month"),
        })
        .safeParse(req.query)
      if (!parsed.success)
        return res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "Filtres invalides", details: parsed.error.flatten() },
        })
      const agencies = agencyFilter(req, res, parsed.data.agency, erpAgencies)
      if (agencies === null) return
      return res.json(deps.erpDb.dashboard(parsed.data.period, agencies))
    },
  )
  // The SQLite ERP sandbox (management pages, BI 360 and every /erp write route) is a
  // demonstration tool on synthetic data. It is never served in production, whatever the
  // organization and even when the file exists on the host.
  const erpGuard: express.RequestHandler = (req, res, next) =>
    !sandboxTenant(req)
      ? sandboxDenied(res)
      : config.NODE_ENV === "production"
      ? res.status(403).json({
          error: { code: "ERP_SANDBOX_DISABLED", message: "Bac à sable ERP de démonstration indisponible en production" },
        })
      : deps.erpDb
      ? next()
      : res.status(503).json({
          error: { code: "DATABASE_UNAVAILABLE", message: "Base de données absente : lancez npm run db:reset" },
        })
  /** Runs a database write and maps business errors to 4xx responses. */
  const erpWrite =
    <S extends z.ZodTypeAny>(schema: S, action: string, fn: (db: ErpDatabase, scope: AgencyScope, input: z.infer<S>, req: express.Request) => { id?: string; reference?: string; supplierInvoiceId?: string }): express.RequestHandler =>
    async (req, res) => {
      const parsed = schema.safeParse(req.body)
      if (!parsed.success)
        return res.status(400).json({
          error: { code: "INVALID_REQUEST", message: parsed.error.issues[0]?.message ?? "Saisie invalide", details: parsed.error.flatten() },
        })
      const scope = scopedAgencies(req, "all")
      if (scope === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Aucune agence autorisée" } })
      // Idempotency-Key (optional): the same key sent again by the same user for the same
      // operation returns the first result and writes nothing. Reusing a key for another
      // payload is refused instead of being silently replayed.
      const rawKey = req.headers["idempotency-key"]
      if (rawKey !== undefined && (typeof rawKey !== "string" || !/^[A-Za-z0-9_.:-]{8,128}$/.test(rawKey)))
        return res.status(400).json({
          error: { code: "INVALID_IDEMPOTENCY_KEY", message: "En-tête Idempotency-Key invalide (8 à 128 caractères : lettres, chiffres, _ . : -)" },
        })
      try {
        const db = deps.erpDb!
        const { result, replayed } = rawKey
          ? idempotentWrite(
              db,
              {
                scope: `${req.principal!.organizationId}|${req.principal!.id}|${action}`,
                key: rawKey,
                fingerprint: crypto.createHash("sha256").update(JSON.stringify([req.params, parsed.data])).digest("hex"),
              },
              () => fn(db, scope, parsed.data, req),
            )
          : { result: fn(db, scope, parsed.data, req), replayed: false }
        if (replayed) {
          res.setHeader("Idempotency-Replayed", "true")
          return res.status(200).json(result)
        }
        await tenant(req).audit({
          actorId: req.principal!.id,
          action,
          resourceType: "erp",
          resourceId: result.id ?? result.reference ?? result.supplierInvoiceId ?? "",
        })
        return res.status(201).json(result)
      } catch (error) {
        if (error instanceof ErpError)
          return res.status(error.status).json({ error: { code: error.code, message: error.message } })
        throw error
      }
    }
  const pageQuery = z.object({
    agency: z.string().max(80).optional(),
    tab: z.string().max(30).optional(),
    days: z.enum(["30", "90", "365", "all"]).default("30"),
    q: z.string().max(100).optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  })
  app.get(
    "/api/v1/erp/pages/:module",
    requireRoles("admin", "manager", "accountant", "commercial"),
    erpGuard,
    (req, res) => {
      const module = z.enum(["sales", "purchases", "inventory", "finance"]).safeParse(req.params.module)
      const parsed = pageQuery.safeParse(req.query)
      if (!module.success || !parsed.success)
        return res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Filtres invalides" } })
      const agencies = agencyFilter(req, res, parsed.data.agency, erpAgencies)
      if (agencies === null) return
      return res.json(managementPage(deps.erpDb!, module.data, agencies, parsed.data))
    },
  )
  app.get(
    "/api/v1/erp/lookups",
    requireRoles("admin", "manager", "accountant", "commercial"),
    erpGuard,
    (req, res) => {
      const agencies = scopedAgencies(req, "all")
      if (agencies === null)
        return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Aucune agence autorisée" } })
      return res.json(lookups(deps.erpDb!, agencies))
    },
  )
  // BI 360 filters. The period is the shared periodSchema (real dates, start <= end); a
  // custom period must name both bounds instead of silently becoming the current year.
  const biFilterSchema = z
    .object({
      agency: z.string().max(80).optional(),
      period: z.enum(["month", "quarter", "year", "custom", "all"]).default("year"),
      customerId: z.string().max(40).optional(),
      supplierId: z.string().max(40).optional(),
      categoryId: z.string().max(40).optional(),
      productId: z.string().max(40).optional(),
      repId: z.string().max(40).optional(),
    })
    .and(periodSchema)
    .refine((f) => f.period !== "custom" || (!!f.from && !!f.to), "Période personnalisée : from et to requis")
  type BiFilters = z.infer<typeof biFilterSchema>
  const invalidBiFilters = (res: express.Response, error: z.ZodError) =>
    res.status(400).json({
      error: { code: "INVALID_REQUEST", message: "Filtres invalides", details: error.flatten() },
    })

  app.get(
    "/api/v1/bi/360",
    requirePermission("analytics.bi.read"),
    requireErpData,
    erpGuard,
    (req, res) => {
      const parsed = z
        .object({
          agency: z.string().max(80).optional(),
          period: z.enum(["month", "quarter", "year", "all"]).default("year"),
          category: z.string().max(20).optional(),
          focusAgency: z.string().max(80).optional(),
        })
        .safeParse(req.query)
      if (!parsed.success)
        return res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Filtres invalides" } })
      const agencies = agencyFilter(req, res, parsed.data.agency, erpAgencies)
      if (agencies === null) return
      const focus =
        parsed.data.category && parsed.data.focusAgency
          ? { categoryId: parsed.data.category, agency: parsed.data.focusAgency }
          : undefined
      return res.json(bi360(deps.erpDb!, agencies, parsed.data.period, focus))
    },
  )

  // BI 360 modules: one permission per business domain (server/permissions.ts), then the same
  // guards for all of them: data source, sandbox tenant, filters, agency scope.
  const biModuleRoutes: {
    path: string
    permission: Permission
    compute: (db: ErpDatabase, scope: AgencyScope, filters: BiFilters) => unknown
  }[] = [
    { path: "cockpit", permission: BI_MODULE_PERMISSION.cockpit, compute: computeExecutiveCockpit },
    { path: "sales", permission: BI_MODULE_PERMISSION.sales, compute: computeSalesIntelligence },
    { path: "profitability", permission: BI_MODULE_PERMISSION.profitability, compute: computeProfitability },
    { path: "purchases", permission: BI_MODULE_PERMISSION.purchases, compute: computePurchases },
    { path: "inventory", permission: BI_MODULE_PERMISSION.inventory, compute: computeInventory },
    { path: "finance", permission: BI_MODULE_PERMISSION.finance, compute: computeFinance },
    { path: "diagnostics", permission: "analytics.bi.read", compute: computeDiagnostics },
    { path: "forecasting", permission: "analytics.bi.read", compute: computeForecasting },
  ]
  for (const route of biModuleRoutes)
    app.get(
      `/api/v1/bi/360/${route.path}`,
      requirePermission(route.permission),
      requireErpData,
      erpGuard,
      (req, res) => {
        const parsed = biFilterSchema.safeParse(req.query)
        if (!parsed.success) return invalidBiFilters(res, parsed.error)
        const agencies = agencyFilter(req, res, parsed.data.agency, erpAgencies)
        if (agencies === null) return
        return res.json(route.compute(deps.erpDb!, agencies, parsed.data))
      },
    )

  // An alert belongs to a business domain: it is listed only to roles that may read that domain.
  const ALERT_PERMISSION: Record<string, Permission> = {
    margin: "bi.profitability.read",
    receivables: "bi.finance.read",
    stock: "bi.inventory.read",
    purchases: "bi.purchasing.read",
    customer: "bi.sales.read",
  }
  app.get(
    "/api/v1/bi/360/alerts",
    requirePermission("analytics.bi.read"),
    requireErpData,
    erpGuard,
    (req, res) => {
      const agencies = scopedAgencies(req, "all")
      if (agencies === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Agence hors périmètre" } })
      const includeAck = req.query.includeAcknowledged === "true"
      const result = computeAlerts(deps.erpDb!, agencies, includeAck)
      const alerts = result.alerts.filter((alert) => {
        const permission = ALERT_PERMISSION[alert.category]
        return permission !== undefined && hasPermission(req.principal?.role, permission)
      })
      return res.json({
        ...result,
        alerts,
        totalCount: alerts.length,
        criticalCount: alerts.filter((alert) => alert.severity === "critical").length,
      })
    },
  )

  app.post(
    "/api/v1/bi/360/alerts/:id/acknowledge",
    requirePermission("analytics.bi.read"),
    requireErpData,
    erpGuard,
    async (req, res) => {
      const alertId = String(req.params.id).slice(0, 200)
      // Only an alert the caller can see (agency scope and domain permission) can be acknowledged.
      const agencies = scopedAgencies(req, "all")
      if (agencies === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Agence hors périmètre" } })
      const alert = computeAlerts(deps.erpDb!, agencies, true).alerts.find((candidate) => candidate.id === alertId)
      const permission = alert ? ALERT_PERMISSION[alert.category] : undefined
      if (!alert || permission === undefined || !hasPermission(req.principal?.role, permission))
        return res.status(404).json({ error: { code: "ALERT_NOT_FOUND", message: "Alerte introuvable dans votre périmètre" } })
      acknowledgeAlert(alertId)
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "bi.alert.acknowledged",
        resourceType: "bi_alert",
        resourceId: alertId,
      })
      return res.json({ success: true, alertId })
    },
  )

  // Export of one module, or of all of them. The module is an enumeration (the list the report
  // generator supports; anything else is a 400), the caller needs the permission of every
  // module exported, and each export is audited.
  const exportModule = z.enum(EXPORT_MODULES)
  app.get(
    "/api/v1/bi/360/export",
    requirePermission("analytics.bi.read"),
    requireErpData,
    erpGuard,
    async (req, res) => {
      const parsed = biFilterSchema.safeParse(req.query)
      const options = z
        .object({ module: exportModule.default("all"), format: z.enum(["csv", "json"]).default("csv") })
        .safeParse({ module: req.query.module, format: req.query.format })
      if (!parsed.success) return invalidBiFilters(res, parsed.error)
      if (!options.success)
        return res.status(400).json({
          error: {
            code: "INVALID_REQUEST",
            message: "Module ou format d’export inconnu",
            details: { modules: exportModule.options, formats: ["csv", "json"] },
          },
        })
      const { module, format } = options.data
      const wanted: BiModule[] = module === "all" ? (Object.keys(BI_MODULE_PERMISSION) as BiModule[]) : [module]
      const refused = wanted.filter((name) => !hasPermission(req.principal?.role, BI_MODULE_PERMISSION[name]))
      if (refused.length)
        return res.status(403).json({
          error: { code: "FORBIDDEN", message: "Export non autorisé pour ce module", details: { modules: refused } },
        })
      const agencies = agencyFilter(req, res, parsed.data.agency, erpAgencies)
      if (agencies === null) return
      const report = generateExportReport(deps.erpDb!, agencies, parsed.data, { format, module })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "bi.export.generated",
        resourceType: "bi_export",
        resourceId: module,
        metadata: {
          format, scope: agencies, period: parsed.data.period,
          from: parsed.data.from ?? null, to: parsed.data.to ?? null, asOf: deps.erpDb!.asOf(),
        },
      })
      res.setHeader("Cache-Control", "no-store")
      if (format === "json") return res.json(report)
      res.setHeader("Content-Type", "text/csv; charset=utf-8")
      res.setHeader("Content-Disposition", `attachment; filename="bi360-rapport-${deps.erpDb!.asOf()}.csv"`)
      return res.send("\uFEFF" + report)
    },
  )
  app.post(
    "/api/v1/erp/sales-invoices",
    requireRoles("admin", "manager", "commercial"),
    erpGuard,
    erpWrite(salesInvoiceInput, "erp.sales_invoice.created", createSalesInvoice),
  )
  app.post(
    "/api/v1/erp/purchase-orders",
    requireRoles("admin", "manager"),
    erpGuard,
    erpWrite(purchaseOrderInput, "erp.purchase_order.created", createPurchaseOrder),
  )
  app.post(
    "/api/v1/erp/purchase-orders/:id/receive",
    requireRoles("admin", "manager"),
    erpGuard,
    erpWrite(
      z.object({ date: isoDate, supplierInvoiceNumber: z.string().trim().max(60).optional() }),
      "erp.purchase_order.received",
      (db, scope, input, req) => receivePurchaseOrder(db, scope, String(req.params.id), input),
    ),
  )
  app.post(
    "/api/v1/erp/stock-movements",
    requireRoles("admin", "manager"),
    erpGuard,
    erpWrite(stockMovementInput, "erp.stock_movement.created", createStockMovement),
  )
  app.post(
    "/api/v1/erp/payments",
    requireRoles("admin", "manager", "accountant"),
    erpGuard,
    erpWrite(paymentInput, "erp.payment.created", createPayment),
  )
  app.get(
    "/api/v1/conversations",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const q = typeof req.query.q === "string" ? req.query.q.trim() : undefined
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50))
      if (!q) return res.json(await tenant(req).listConversations(req.principal!.id, limit))
      // total = number of conversations matching the search (the store returns at most 50).
      const conversations = await tenant(req).searchConversations(req.principal!.id, q.slice(0, 200))
      return res.json({ conversations: conversations.slice(0, limit), total: conversations.length })
    },
  )
  app.post(
    "/api/v1/conversations",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const parsed = z
        .object({ title: z.string().trim().min(1).max(120).optional() })
        .safeParse(req.body)
      if (!parsed.success) return res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "Titre invalide" },
        })
      const title = parsed.data.title || `Discussion ${new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
      const c = await tenant(req).createConversation(
        req.principal!.id,
        title,
      )
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "conversation.created",
        resourceType: "conversation",
        resourceId: c.id,
      })
      return res.status(201).json(c)
    },
  )
  app.get(
    "/api/v1/conversations/:id",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const id = String(req.params.id)
      const c = uuid.safeParse(id).success
        ? await tenant(req).getConversation(id, req.principal!.id)
        : undefined
      return c ? res.json(c) : res.status(404).json({
            error: { code: "NOT_FOUND", message: "Conversation introuvable" },
          })
    },
  )
  app.patch(
    "/api/v1/conversations/:id",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const id = String(req.params.id)
      if (!uuid.safeParse(id).success) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Conversation introuvable" },
        })
      const parsed = z
        .object({ title: z.string().trim().min(1).max(120) })
        .safeParse(req.body)
      if (!parsed.success) return res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "Titre invalide" },
        })
      const updated = await tenant(req).updateConversation(id, req.principal!.id, { title: parsed.data.title })
      if (!updated) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Conversation introuvable" },
        })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "conversation.updated",
        resourceType: "conversation",
        resourceId: id,
      })
      return res.json(updated)
    },
  )
  app.delete(
    "/api/v1/conversations/:id",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const id = String(req.params.id)
      if (!uuid.safeParse(id).success) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Conversation introuvable" },
        })
      const deleted = await tenant(req).deleteConversation(id, req.principal!.id)
      if (!deleted) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Conversation introuvable" },
        })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "conversation.deleted",
        resourceType: "conversation",
        resourceId: id,
      })
      return res.json({ success: true, id })
    },
  )
  app.get(
    "/api/v1/copilot/preferences",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const prefs = await tenant(req).getUserPreferences(req.principal!.id)
      return res.json({ preferences: prefs })
    },
  )
  app.put(
    "/api/v1/copilot/preferences",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const parsed = z
        .object({
          key: z.string().trim().min(1).max(60),
          // A JSON value is required: `undefined` cannot be stored (it used to fail in the
          // store and answer 500). `null` is a value; use DELETE to remove a preference.
          value: z.json().refine((value) => JSON.stringify(value).length <= 8_192, "Valeur trop volumineuse"),
        })
        .safeParse(req.body)
      if (!parsed.success) return res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "Préférence invalide" },
        })
      await tenant(req).setUserPreference(req.principal!.id, parsed.data.key, parsed.data.value)
      return res.json({ success: true })
    },
  )
  app.delete(
    "/api/v1/copilot/preferences",
    requireRoles("admin", "manager", "accountant", "commercial"),
    async (req, res) => {
      const key = typeof req.query.key === "string" ? req.query.key : undefined
      if (key) {
        await tenant(req).deleteUserPreference(req.principal!.id, key)
      } else {
        await tenant(req).clearUserPreferences(req.principal!.id)
      }
      return res.json({ success: true })
    },
  )

  // Agentic Intelligence Suite: scoped deterministic investigations, read-only only.
  const specialistQuery = z.object({
    agency: z.string().max(80).optional(),
    from:isoDate.optional(),to:isoDate.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  const agentHandlers = [
    {
      path: "/api/v1/agentic/financial-strategy/analysis",
      domain: "financial_strategy",
      roles: ["admin", "manager", "accountant"] as const,
      compute: analyzeFinancialStrategy,
    },
    {
      path: "/api/v1/agentic/supply-chain/recommendations",
      domain: "supply_chain_intelligence",
      roles: ["admin", "manager"] as const,
      compute: analyzeSupplyChain,
    },
    {
      path: "/api/v1/agentic/business-strategy/scenarios",
      domain: "business_strategy",
      roles: ["admin", "manager"] as const,
      compute: analyzeBusinessStrategy,
    },
  ]
  for (const handler of agentHandlers) {
    app.get(handler.path, requireRoles(...handler.roles), requireErpData, async (req, res) => {
      const parsed = specialistQuery.safeParse(req.query)
      if (!parsed.success) return res.status(400).json({
        error: { code: "INVALID_REQUEST", message: "Paramètres Agentic invalides", details: parsed.error.flatten() },
      })
      const dataset = data()
      const scope = agencyFilter(req, res, parsed.data.agency, () => sourceAgencies(dataset))
      if (scope === null) return
      if(parsed.data.from&&parsed.data.to&&parsed.data.from>parsed.data.to)
        return res.status(400).json({error:{code:"INVALID_REQUEST",message:"Période inversée"}})
      const result = handler.compute({ scope, dataset, limit: parsed.data.limit,
        period:{from:parsed.data.from,to:parsed.data.to} })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "agentic." + handler.domain + ".investigated",
        resourceType: "agentic",
        resourceId: handler.domain,
        metadata: { scope, from:parsed.data.from??null,to:parsed.data.to??null,
          asOf: result.snapshot.asOf, findings: result.findings.length, executionMode: result.executionMode },
      })
      res.setHeader("Cache-Control", "no-store")
      return res.json(result)
    })
  }

  // AI Director delegates to allow-listed specialists. Not a free-form LLM tool executor.
  app.post(
    "/api/v1/agentic/ai-director/investigate",
    requireRoles("admin", "manager"),
    requireErpData,
    async (req, res) => {
      const parsed = z.object({
        objective: z.string().trim().min(5).max(500),
        agency: z.string().max(80).optional(),
        from:isoDate.optional(),to:isoDate.optional(),
        agents: z.array(z.enum(DIRECTOR_AGENTS as [string, ...string[]])).min(1).max(4).optional(),
        limit: z.number().int().min(1).max(100).default(10),
      }).safeParse(req.body)
      if (!parsed.success) return res.status(400).json({
        error: { code: "INVALID_REQUEST", message: "Mission Director invalide", details: parsed.error.flatten() },
      })
      const dataset = data()
      const scope = agencyFilter(req, res, parsed.data.agency, () => sourceAgencies(dataset))
      if (scope === null) return
      if(parsed.data.from&&parsed.data.to&&parsed.data.from>parsed.data.to)
        return res.status(400).json({error:{code:"INVALID_REQUEST",message:"Période inversée"}})
      const result = investigateWithDirector({
        objective: parsed.data.objective, scope, dataset,
        period:{from:parsed.data.from,to:parsed.data.to},
        agents: parsed.data.agents as typeof DIRECTOR_AGENTS | undefined,
        limit: parsed.data.limit,
      })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "agentic.ai_director.investigated",
        resourceType: "agentic",
        resourceId: "ai-director",
        metadata: {
          scope, from:parsed.data.from??null,to:parsed.data.to??null,
          asOf: result.snapshot.asOf, agents: result.plan.map((step) => step.agent),
          findings: result.summary.totalFindings, erpWrites: 0,
        },
      })
      res.setHeader("Cache-Control", "no-store")
      return res.json(result)
    },
  )
  // Revenue Growth Agent pilot: deterministic, scoped, read-only, no CRM or ERP writes.
  app.get(
    "/api/v1/agentic/revenue-growth/opportunities",
    requirePermission("agentic.read"),
    requireErpData,
    async (req, res) => {
      const parsed = z.object({
        agency: z.string().max(80).optional(),
        from:isoDate.optional(),to:isoDate.optional(),
        windowDays: z.coerce.number().int().min(30).max(365).default(90),
        dormantDays: z.coerce.number().int().min(30).max(365).default(90),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        minChangePercent: z.coerce.number().min(0).max(100).optional(),
        minChangeTnd: z.coerce.number().min(0).max(1_000_000_000).optional(),
      }).safeParse(req.query)
      if (!parsed.success) return res.status(400).json({
        error: { code: "INVALID_REQUEST", message: "Paramètres Agentic invalides", details: parsed.error.flatten() },
      })
      const dataset = data()
      const scope = agencyFilter(req, res, parsed.data.agency, () => sourceAgencies(dataset))
      if (scope === null) return
      if(parsed.data.from&&parsed.data.to&&parsed.data.from>parsed.data.to)
        return res.status(400).json({error:{code:"INVALID_REQUEST",message:"Période inversée"}})
      const result = analyzeRevenueGrowth({
        scope, dataset, period:{from:parsed.data.from,to:parsed.data.to},windowDays: parsed.data.windowDays,
        dormantDays: parsed.data.dormantDays, limit: parsed.data.limit,
        minChangePercent: parsed.data.minChangePercent, minChangeTnd: parsed.data.minChangeTnd,
      })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "agentic.revenue_growth.investigated",
        resourceType: "agentic",
        resourceId: "revenue-growth",
        metadata: {
          scope, from:parsed.data.from??null,to:parsed.data.to??null,asOf: result.snapshot.asOf,
          customersAnalyzed: result.analysis.customersAnalyzed,
          returned: result.analysis.returned,
          executionMode: result.executionMode,
        },
      })
      res.setHeader("Cache-Control", "no-store")
      return res.json(result)
    },
  )
  /**
   * Timestamps of one Copilot turn. The question is dated when it was asked, strictly after
   * the last stored message, and the answer strictly after the question: a history sorted by
   * date always reads in the order it was written (question and answer used to carry the same
   * instant, which left their order undefined).
   */
  const turnTimestamps = (askedAt: number, conversation: { messages: { createdAt: string | Date }[] }) => {
    const last = conversation.messages.at(-1)?.createdAt
    const question = Math.max(askedAt, last ? new Date(last).getTime() + 1 : 0)
    return {
      question: new Date(question).toISOString(),
      answer: new Date(Math.max(Date.now(), question + 1)).toISOString(),
    }
  }
  app.post(
    "/api/v1/copilot/query",
    requireRoles("admin", "manager", "accountant", "commercial"),
    copilotLimiter,
    requireErpData,
    async (req, res) => {
      const parsed = z
        .object({
          question: z.string().trim().min(3).max(1000),
          conversationId: z.string().uuid().optional(),
          filters: z
            .object({ agency: z.string().max(80).optional() })
            .and(periodSchema)
            .optional(),
        })
        .safeParse(req.body)
      if (!parsed.success) return res.status(400).json({
          error: {
            code: "INVALID_REQUEST",
            message: "Question invalide",
            details: parsed.error.flatten(),
          },
        })
      const requested = parsed.data.filters?.agency || "all"
      const dataset = data()
      const scope = agencyFilter(req, res, requested, () => sourceAgencies(dataset))
      if (scope === null) return
      let c = parsed.data.conversationId
        ? await tenant(req).getConversation(
            parsed.data.conversationId,
            req.principal!.id,
          )
        : undefined
      if (parsed.data.conversationId && !c) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Conversation introuvable" },
        })

      // If no conversation provided, auto-create one
      if (!c) {
        const autoTitle = parsed.data.question.slice(0, 50).trim()
        c = await tenant(req).createConversation(req.principal!.id, autoTitle)
      }

      const askedAt = Date.now()
      const answer = await processConversationalQuery(
        parsed.data.question,
        {
          scope,
          explicitAgency: requested === "all" ? undefined : requested,
          from: parsed.data.filters?.from,
          to: parsed.data.filters?.to,
          conversation: c,
          erpDb: deps.erpDb,
          dataset,
          llm: deps.llm,
        },
      )
      if (c) {
        const at = turnTimestamps(askedAt, c)
        await tenant(req).addMessage(c.id, {
          role: "user",
          content: parsed.data.question,
          createdAt: at.question,
        })
        await tenant(req).addMessage(c.id, {
          role: "assistant",
          content: answer.answer,
          sources: answer.sources,
          createdAt: at.answer,
        })
      }
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "copilot.queried",
        resourceType: "copilot",
        resourceId: c ? c.id : "ephemeral",
        metadata: { sourceCount: answer.sources.length },
      })
      return res.json({
        ...answer,
        conversationId: c ? c.id : undefined,
      })
    },
  )
  app.post(
    "/api/v1/copilot/query/stream",
    requireRoles("admin", "manager", "accountant", "commercial"),
    copilotLimiter,
    requireErpData,
    async (req, res) => {
      const parsed = z
        .object({
          question: z.string().trim().min(3).max(1000),
          conversationId: z.string().uuid().optional(),
          filters: z
            .object({ agency: z.string().max(80).optional() })
            .and(periodSchema)
            .optional(),
        })
        .safeParse(req.body)
      if (!parsed.success) return res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "Question invalide", details: parsed.error.flatten() },
        })
      const requested = parsed.data.filters?.agency || "all"
      const dataset = data()
      const scope = agencyFilter(req, res, requested, () => sourceAgencies(dataset))
      if (scope === null) return

      let conv = parsed.data.conversationId
        ? await tenant(req).getConversation(parsed.data.conversationId, req.principal!.id)
        : undefined
      if (parsed.data.conversationId && !conv) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Conversation introuvable" },
        })

      // If no conversation provided, auto-create one
      if (!conv) {
        const autoTitle = parsed.data.question.slice(0, 50).trim()
        conv = await tenant(req).createConversation(req.principal!.id, autoTitle)
      }

      res.setHeader("Content-Type", "text/event-stream")
      res.setHeader("Cache-Control", "no-cache, no-transform")
      res.setHeader("Connection", "keep-alive")
      res.flushHeaders?.()

      const sendEvent = (event: string, payload: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
      }

      sendEvent("init", { conversationId: conv.id, title: conv.title })
      sendEvent("status", { state: "thinking", message: "Calcul de la réponse sur les données de démonstration…" })

      const askedAt = Date.now()
      const answer = await processConversationalQuery(
        parsed.data.question,
        {
          scope,
          explicitAgency: requested === "all" ? undefined : requested,
          from: parsed.data.filters?.from,
          to: parsed.data.filters?.to,
          conversation: conv,
          erpDb: deps.erpDb,
          dataset,
          llm: deps.llm,
        },
      )

      if (answer.tool) {
        sendEvent("tool", { tool: answer.tool, status: answer.status })
      }

      // Stream text in chunks
      const words = answer.answer.split(" ")
      for (let i = 0; i < words.length; i += 3) {
        const chunk = words.slice(i, i + 3).join(" ") + (i + 3 < words.length ? " " : "")
        sendEvent("delta", { delta: chunk })
      }

      const at = turnTimestamps(askedAt, conv)
      await tenant(req).addMessage(conv.id, {
        role: "user",
        content: parsed.data.question,
        createdAt: at.question,
      })
      await tenant(req).addMessage(conv.id, {
        role: "assistant",
        content: answer.answer,
        sources: answer.sources,
        createdAt: at.answer,
      })

      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "copilot.streamed",
        resourceType: "copilot",
        resourceId: conv.id,
        metadata: { sourceCount: answer.sources.length },
      })

      sendEvent("done", {
        ...answer,
        conversationId: conv.id,
      })
      return res.end()
    },
  )
  app.post(
    "/api/v1/documents",
    requirePermission("documents.upload"),
    uploadLimiter,
    upload.single("file"),
    async (req, res) => {
      if (!req.file) return res.status(400).json({
          error: { code: "FILE_REQUIRED", message: "Aucun fichier reçu" },
        })
      const signature = req.file.buffer.subarray(0, 5).toString("latin1")
      const expected = allowed.get(req.file.mimetype)
      if (!expected || !signature.startsWith(expected))
        return res.status(415).json({
          error: {
            code: "UNSUPPORTED_FILE",
            message: "Contenu non autorisé",
          },
        })
      const scope = scopedAgencies(req, String(req.body.agency || "all"))
      if (scope === null) return res.status(403).json({
          error: {
            code: "AGENCY_FORBIDDEN",
            message: "Agence hors périmètre",
          },
        })
      if (scope === "*" || scope.length !== 1) return res.status(400).json({
          error: {
            code: "AGENCY_REQUIRED",
            message: "Une agence autorisée est requise",
          },
        })
      const agency = scope[0]
      const id = crypto.randomUUID()
      const extension =
        req.file.mimetype === "application/pdf"
          ? ".pdf"
          : req.file.mimetype === "image/png"
            ? ".png"
            : ".jpg"
      // One directory per organization; the organization id is validated (^[a-z0-9-]+$).
      const storageKey = `${req.principal!.organizationId}/${id}${extension}`
      const sha256 = crypto
        .createHash("sha256")
        .update(req.file.buffer)
        .digest("hex")
      const existing = await tenant(req).findDocumentByHash(sha256)
      if (existing) {
        res.location(`/api/v1/documents/${existing.id}`)
        return res.status(409).json({
          error: {
            code: "DUPLICATE_DOCUMENT",
            message: "Ce fichier a déjà été importé",
            details: {
              existingId: existing.id,
              status: existing.status,
              action: "OPEN_EXISTING",
            },
          },
        })
      }
      await fs.mkdir(path.dirname(path.join(uploadDir, storageKey)), { recursive: true })
      await fs.writeFile(path.join(uploadDir, storageKey), req.file.buffer, {
        flag: "wx",
      })
      try {
        await tenant(req).createDocument({
          id,
          ownerId: req.principal!.id,
          agency,
          filename: path.basename(req.file.originalname),
          storageKey,
          mimeType: req.file.mimetype,
          size: req.file.size,
          sha256,
          status: "needs_review",
          createdAt: new Date().toISOString(),
        })
      } catch (error) {
        await fs.unlink(path.join(uploadDir, storageKey)).catch(() => {})
        throw error
      }
      let extraction
      try {
        extraction = await ocr.extract({
          buffer: req.file.buffer,
          mimeType: req.file.mimetype,
        })
      } catch (err) {
        // Keep the stored file so extraction can be retried, but never leave the
        // record looking reviewable.
        req.log.warn({ err, documentId: id }, "ocr extraction failed")
        await tenant(req).updateDocumentStatus(id, "failed")
        await tenant(req).audit({
          actorId: req.principal!.id,
          action: "document.ocr_failed",
          resourceType: "document",
          resourceId: id,
        })
        return res.status(502).json({
          error: {
            code: "OCR_FAILED",
            message: "Extraction OCR indisponible, réessayez plus tard",
            details: { id, status: "failed" },
          },
        })
      }
      await tenant(req).saveExtraction(id, extraction)
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "document.uploaded",
        resourceType: "document",
        resourceId: id,
        metadata: {
          agency,
          mimeType: req.file.mimetype,
          size: req.file.size,
        },
      })
      return res.status(201).json({
        id,
        filename: path.basename(req.file.originalname),
        mimeType: req.file.mimetype,
        size: req.file.size,
        status: "needs_review",
        extraction,
        erpSubmission: (sandboxTenant(req) ? purchaseSubmission(deps.erpDb, req.principal!.organizationId, id) : null) ?? { status: "not_submitted", adapter: erp.name },
      })
    },
  )
  app.get(
    "/api/v1/documents",
    requirePermission("documents.read"),
    async (req, res) => {
      const scope = scopedAgencies(req, String(req.query.agency || "all"))
      if (scope === null) return res.status(403).json({
          error: {
            code: "AGENCY_FORBIDDEN",
            message: "Agence hors périmètre",
          },
        })
      const documents = await tenant(req).listDocuments(
        scope === "*" ? undefined : scope,
      )
      return res.json({
        documents: documents.map((doc) => ({
          id: doc.id,
          filename: doc.filename,
          mimeType: doc.mimeType,
          size: doc.size,
          status: doc.status,
          agency: doc.agency,
          createdAt: doc.createdAt,
          erpSubmission: (sandboxTenant(req) ? purchaseSubmission(deps.erpDb, req.principal!.organizationId, doc.id) : null) ?? { status: "not_submitted", adapter: erp.name },
        })),
      })
    },
  )
  app.get(
    "/api/v1/documents/:id",
    requirePermission("documents.read"),
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success
        ? await tenant(req).getDocument(id)
        : undefined
      if (!doc) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Document introuvable" },
        })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({
          error: {
            code: "AGENCY_FORBIDDEN",
            message: "Document hors périmètre",
          },
        })
      const extraction = await tenant(req).getExtraction(doc.id)
      return res.json({
        ...doc,
        storageKey: undefined,
        sha256: undefined,
        extraction: extraction ?? null,
        processing: {
          status: doc.status === "failed" ? "failed" : extraction ? "succeeded" : "pending",
          events: extraction?.events ?? [],
          error: doc.status === "failed" ? { code: "OCR_FAILED", message: "La dernière extraction OCR a échoué" } : null,
        },
        capabilities: documentCapabilities(
          req,
          doc,
          doc.status,
          extraction,
          doc.status === "needs_review" && !hasBlockingIssues((await approvalIssues(req, res, extraction)).issues),
        ),
        erpSubmission: (sandboxTenant(req) ? purchaseSubmission(deps.erpDb, req.principal!.organizationId, doc.id) : null) ?? { status: "not_submitted", adapter: erp.name },
      })
    },
  )
  app.post(
    "/api/v1/documents/:id/retry",
    requirePermission("documents.upload"),
    uploadLimiter,
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success ? await tenant(req).getDocument(id) : undefined
      if (!doc) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
      if (doc.status !== "failed" && doc.status !== "needs_review") return res.status(409).json({ error: { code: "INVALID_STATE", message: `Nouvelle extraction impossible au statut ${doc.status}` } })
      let content: Buffer
      try { content = await fs.readFile(path.resolve(uploadDir, doc.storageKey)) }
      catch { return res.status(410).json({ error: { code: "FILE_MISSING", message: "Fichier original indisponible" } }) }
      try {
        const extraction = await ocr.extract({ buffer: content, mimeType: doc.mimeType })
        await tenant(req).saveExtraction(doc.id, extraction)
        await tenant(req).updateDocumentStatus(doc.id, "needs_review")
        await tenant(req).audit({ actorId: req.principal!.id, action: "document.ocr_retried", resourceType: "document", resourceId: doc.id })
        return res.json({ id: doc.id, status: "needs_review", extraction, processing: { status: "succeeded", events: extraction.events ?? [], error: null } })
      } catch (error) {
        req.log.warn({ err: error, documentId: doc.id }, "ocr retry failed")
        await tenant(req).updateDocumentStatus(doc.id, "failed")
        await tenant(req).audit({ actorId: req.principal!.id, action: "document.ocr_retry_failed", resourceType: "document", resourceId: doc.id })
        return res.status(502).json({ error: { code: "OCR_FAILED", message: "Extraction OCR indisponible, réessayez plus tard", details: { id: doc.id, status: "failed" } } })
      }
    },
  )
  app.get(
    "/api/v1/documents/:id/validation",
    requirePermission("documents.read"),
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success ? await tenant(req).getDocument(id) : undefined
      if (!doc) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
      const { issues, stored } = await approvalIssues(req, res, await tenant(req).getExtraction(doc.id))
      const rules = stored ? { revision: stored.revision, verified: stored.rules.verified, source: stored.rules.source } : null
      return res.json({ ready: !hasBlockingIssues(issues), issues, rules })
    },
  )
  // Audit trail of one document, oldest first. Same checks as the document itself; the
  // lookup and the audit query are both tenant-scoped.
  app.get(
    "/api/v1/documents/:id/history",
    requirePermission("documents.read"),
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success ? await tenant(req).getDocument(id) : undefined
      if (!doc) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
      return res.json({ events: await tenant(req).listAuditEvents("document", doc.id) })
    },
  )
  app.post(
    "/api/v1/documents/:id/reject",
    requirePermission("invoice.approve"),
    async (req, res) => {
      const id = String(req.params.id), reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : ""
      if (!reason || reason.length > 500) return res.status(400).json({ error: { code: "REASON_REQUIRED", message: "Un motif de rejet est requis (500 caractères maximum)" } })
      const doc = uuid.safeParse(id).success ? await tenant(req).getDocument(id) : undefined
      if (!doc) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
      if (doc.status !== "needs_review") return res.status(409).json({ error: { code: "INVALID_STATE", message: `Rejet impossible au statut ${doc.status}` } })
      if (!await tenant(req).transitionDocumentStatus(doc.id, ["needs_review"], "rejected"))
        return res.status(409).json({ error: { code: "STATE_CONFLICT", message: "Le document a été modifié par un autre utilisateur" } })
      await tenant(req).recordApprovalEvent({ documentId: doc.id, actorId: req.principal!.id, decision: "rejected", correction: { reason } })
      await tenant(req).audit({ actorId: req.principal!.id, action: "document.rejected", resourceType: "document", resourceId: doc.id, metadata: { reason } })
      return res.json({ id: doc.id, status: "rejected" })
    },
  )
  app.post(
    "/api/v1/documents/:id/reopen",
    requirePermission("invoice.correct"),
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success ? await tenant(req).getDocument(id) : undefined
      if (!doc) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
      if (!["approved", "rejected", "failed"].includes(doc.status)) return res.status(409).json({ error: { code: "INVALID_STATE", message: `Réouverture impossible au statut ${doc.status}` } })
      if (!await tenant(req).transitionDocumentStatus(doc.id, ["approved", "rejected", "failed"], "needs_review"))
        return res.status(409).json({ error: { code: "STATE_CONFLICT", message: "Le document a été modifié par un autre utilisateur" } })
      await tenant(req).recordApprovalEvent({ documentId: doc.id, actorId: req.principal!.id, decision: "reopened" })
      await tenant(req).audit({ actorId: req.principal!.id, action: "document.reopened", resourceType: "document", resourceId: doc.id })
      return res.json({ id: doc.id, status: "needs_review" })
    },
  )
  // Manual correction: writes a new extraction version, never edits the previous one.
  app.post(
    "/api/v1/documents/:id/corrections",
    requirePermission("invoice.correct"),
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success ? await tenant(req).getDocument(id) : undefined
      if (!doc) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
      const parsed = correctionRequestSchema.safeParse(req.body)
      if (!parsed.success) return res.status(400).json({ error: { code: "INVALID_CORRECTION", message: "Correction invalide : champ, valeur ou motif", details: parsed.error.flatten() } })
      if (doc.status !== "needs_review") return res.status(409).json({ error: { code: "INVALID_STATE", message: `Correction impossible au statut ${doc.status}` } })
      if (sandboxTenant(req) && purchaseSubmission(deps.erpDb, req.principal!.organizationId, doc.id))
        return res.status(409).json({ error: { code: "ALREADY_INTEGRATED", message: "Facture déjà enregistrée dans les achats du bac à sable : correction impossible" } })
      const conflict = () => res.status(409).json({ error: { code: "STATE_CONFLICT", message: "Le document a été modifié par un autre utilisateur" } })
      // "processing" holds the document while the new version is written: a concurrent approval,
      // rejection or correction loses the compare-and-set instead of deciding on a stale version.
      if (!await tenant(req).transitionDocumentStatus(doc.id, ["needs_review"], "processing")) return conflict()
      try {
        const current = await tenant(req).getExtraction(doc.id)
        if (!current) return res.status(409).json({ error: { code: "EXTRACTION_MISSING", message: "Aucune extraction à corriger" } })
        if ((current.corrections?.length ?? 0) !== parsed.data.expectedCorrections) return conflict()
        const { extraction, applied } = applyCorrections(current, parsed.data, req.principal!.id)
        await tenant(req).saveExtraction(doc.id, extraction)
        await tenant(req).audit({
          actorId: req.principal!.id,
          action: "document.corrected",
          resourceType: "document",
          resourceId: doc.id,
          metadata: { reason: parsed.data.reason, corrections: applied.map(({ field, previousValue, correctedValue }) => ({ field, previousValue, correctedValue })) },
        })
        return res.json({ id: doc.id, status: "needs_review", extraction })
      } catch (error) {
        if (error instanceof CorrectionError) return res.status(400).json({ error: { code: "INVALID_CORRECTION", message: error.message, details: { field: error.field } } })
        throw error
      } finally {
        await tenant(req).transitionDocumentStatus(doc.id, ["processing"], "needs_review")
      }
    },
  )
  // Original file, for the review viewer. Same checks as the metadata: permission, tenant
  // (the lookup is tenant-scoped) and agency. Served inline with a sandboxing CSP.
  app.get(
    "/api/v1/documents/:id/file",
    requirePermission("documents.read"),
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success
        ? await tenant(req).getDocument(id)
        : undefined
      if (!doc)
        return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      if (scopedAgencies(req, doc.agency) === null)
        return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
      const file = path.resolve(uploadDir, doc.storageKey)
      if (!file.startsWith(uploadDir + path.sep))
        return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
      let content: Buffer
      try {
        content = await fs.readFile(file)
      } catch {
        return res.status(410).json({ error: { code: "FILE_MISSING", message: "Fichier original indisponible" } })
      }
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "document.file_read",
        resourceType: "document",
        resourceId: doc.id,
      })
      res.setHeader("Content-Type", doc.mimeType)
      res.setHeader("Content-Disposition", `inline; filename="${doc.id}${path.extname(doc.storageKey)}"`)
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'")
      res.setHeader("Cache-Control", "private, no-store")
      return res.send(content)
    },
  )
  app.post(
    "/api/v1/documents/:id/approve",
    requirePermission("invoice.approve"),
    async (req, res) => {
      const id = String(req.params.id)
      const doc = uuid.safeParse(id).success
        ? await tenant(req).getDocument(id)
        : undefined
      if (!doc) return res.status(404).json({
          error: { code: "NOT_FOUND", message: "Document introuvable" },
        })
      if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({
          error: {
            code: "AGENCY_FORBIDDEN",
            message: "Document hors périmètre",
          },
        })
      // Segregation of duties, checked before any state is read or changed.
      if (isOwnDocument(req, doc)) return res.status(403).json({
          error: {
            code: "SELF_APPROVAL_FORBIDDEN",
            message: "Le déposant d’un document ne peut pas l’approuver : un second valideur est requis",
          },
        })
      if (doc.status !== "needs_review") return res.status(409).json({
          error: {
            code: "INVALID_STATE",
            message: `Document au statut ${doc.status} : approbation impossible`,
          },
        })
      const extraction = await tenant(req).getExtraction(doc.id)
      if (hasCorrected(req, extraction)) return res.status(403).json({
          error: {
            code: "SELF_APPROVAL_FORBIDDEN",
            message: "La personne qui a corrigé l’extraction ne peut pas approuver la facture : un second valideur est requis",
          },
        })
      const hardMissingFields = extraction?.missingFields.filter((field) => !["supplier", "lines"].includes(field)) ?? []
      if (!extraction || hardMissingFields.length) return res.status(409).json({
          error: {
            code: "EXTRACTION_INCOMPLETE",
            message: "Approbation impossible sans extraction validée",
            details: { missingFields: hardMissingFields },
          },
        })
      const fields = extraction.fields as InvoiceInput & { supplier?: string }
      const stored = await tenant(req).getFinancialRules()
      const usable = rulesUsable(stored?.rules, res.locals.organization as Organization)
      if (!usable.ok)
        return res.status(409).json({ error: { code: usable.code, message: usable.message } })
      let issues = validateInvoice(
        { ...fields, supplierId: fields.supplierId ?? fields.supplier },
        { rules: stored!.rules },
      )
      if (extraction.missingFields.includes("supplier"))
        issues = issues.filter((issue) => issue.code !== "MISSING_SUPPLIER")
      if (extraction.missingFields.includes("lines"))
        issues = issues.filter((issue) => !["HT_MISMATCH", "VAT_MISMATCH"].includes(issue.code))
      const blockingIssues = issues.filter((issue) => issue.severity === "blocking")
      if (blockingIssues.length) return res.status(409).json({
          error: {
            code: "VALIDATION_FAILED",
            message: "La facture extraite comporte des incohérences",
            details: { issues: blockingIssues },
          },
        })
      const remarks = [
        ...extraction.missingFields
          .filter((field) => ["supplier", "lines"].includes(field))
          .map((field) => ({ code: "FIELD_MISSING", severity: "warning" as const, field, message: `Champ non reconnu par l’OCR : ${field}. À vérifier lors du rapprochement.` })),
        ...issues.filter((issue) => issue.severity === "warning"),
      ]
      if (!await tenant(req).transitionDocumentStatus(doc.id, ["needs_review"], "approved"))
        return res.status(409).json({ error: { code: "STATE_CONFLICT", message: "Le document a été modifié par un autre utilisateur" } })
      await tenant(req).recordApprovalEvent({ documentId: doc.id, actorId: req.principal!.id, decision: "approved", ...(remarks.length ? { correction: { acknowledgedRemarks: remarks } } : {}) })
      await tenant(req).audit({
        actorId: req.principal!.id,
        action: "document.approved",
        resourceType: "document",
        resourceId: doc.id,
        metadata: remarks.length ? { acknowledgedRemarks: remarks } : undefined,
      })
      return res.json({
        id: doc.id,
        status: "approved",
        // Which rules the totals were checked against, and whether an accountant validated them.
        financialRules: { revision: stored!.revision, verified: stored!.rules.verified, source: stored!.rules.source },
        remarks,
      })
    },
  )
  app.post("/api/v1/documents/:id/purchases", requirePermission("erp.integrate"), erpGuard, async (req, res) => {
    const doc = uuid.safeParse(req.params.id).success ? await tenant(req).getDocument(String(req.params.id)) : undefined
    if (!doc) return res.status(404).json({ error: { code: "NOT_FOUND", message: "Document introuvable" } })
    if (scopedAgencies(req, doc.agency) === null) return res.status(403).json({ error: { code: "AGENCY_FORBIDDEN", message: "Document hors périmètre" } })
    if (doc.status !== "approved") return res.status(409).json({ error: { code: "NOT_APPROVED", message: "La facture doit être approuvée" } })
    // Each line is either a catalogue article or a new one the reviewer asked to create.
    const newProduct = z.object({ name: z.string().trim().min(2).max(120), categoryId: z.string().min(1).max(20) }).strict()
    const parsed = z
      .object({
        supplierId: z.string().min(1).optional(),
        newSupplier: z.object({ name: z.string().trim().min(2).max(120), taxId: z.string().trim().max(40).optional() }).strict().optional(),
        productIds: z.array(z.string().min(1)).min(1).max(500).optional(),
        lines: z.array(z.union([z.object({ productId: z.string().min(1) }).strict(), z.object({ newProduct }).strict()])).min(1).max(500).optional(),
        receiptConfirmed: z.literal(true),
      })
      .strict()
      .refine((b) => Boolean(b.supplierId) !== Boolean(b.newSupplier) && Boolean(b.productIds) !== Boolean(b.lines))
      .safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Fournisseur, articles et confirmation de réception requis" } })
    const supplierRef = parsed.data.newSupplier ?? parsed.data.supplierId!
    const productRefs = parsed.data.productIds ?? parsed.data.lines!.map((l) => ("productId" in l ? l.productId : l.newProduct))
    const extraction = await tenant(req).getExtraction(doc.id)
    const stored = await tenant(req).getFinancialRules()
    const usable = rulesUsable(stored?.rules, res.locals.organization as Organization)
    // The ERP supplier selected and submitted by the reviewer is authoritative for this
    // step. A supplier name missed by OCR must not invalidate that explicit human choice.
    const integrationMissing = missingFieldsForPurchase(extraction?.missingFields ?? [])
    if (!usable.ok || !extraction || integrationMissing.length) return res.status(409).json({ error: { code: "VALIDATION_FAILED", message: "Extraction ou règles financières non validées", details: { missingFields: integrationMissing } } })
    const invoice = { ...extraction.fields, supplierId: parsed.data.supplierId ?? `new:${parsed.data.newSupplier!.name}` } as InvoiceInput
    const issues = validateInvoice(invoice, { rules: stored!.rules })
    const blockingIssues = issues.filter((issue) => issue.severity === "blocking")
    if (blockingIssues.length) return res.status(409).json({ error: { code: "VALIDATION_FAILED", message: "La facture comporte des incohérences", details: { issues: blockingIssues } } })
    try {
      const result = importPurchase(deps.erpDb!, scopedAgencies(req, doc.agency)!, req.principal!.organizationId, doc.id, doc.agency, invoice, supplierRef, productRefs)
      await tenant(req).audit({ actorId: req.principal!.id, action: "document.purchases_integrated", resourceType: "document", resourceId: doc.id, metadata: result })
      return res.json(result)
    } catch (error) {
      if (error instanceof ErpError) return res.status(error.status).json({ error: { code: "PURCHASE_IMPORT_FAILED", message: error.message } })
      throw error
    }
  })
  // Organization financial rules. Reading is open to document reviewers; changing them is
  // reserved to settings.manage. Any change clears the verification unless the same request
  // marks them verified, which records the acting user and time.
  app.get(
    "/api/v1/settings/financial-rules",
    requirePermission("documents.read"),
    async (req, res) => {
      const stored = await tenant(req).getFinancialRules()
      if (!stored)
        return res.status(404).json({ error: { code: "FINANCIAL_RULES_MISSING", message: "Règles financières non configurées pour cette organisation" } })
      return res.json(stored)
    },
  )
  app.put(
    "/api/v1/settings/financial-rules",
    requirePermission("settings.manage"),
    async (req, res) => {
      const parsed = z
        .object({
          rules: financialRulesSchema.omit({ verified: true, verifiedBy: true, verifiedAt: true }).strict(),
          markVerified: z.boolean(),
          expectedRevision: z.number().int().min(0).optional(),
        })
        .strict()
        .safeParse(req.body)
      if (!parsed.success)
        return res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Règles invalides", details: parsed.error.flatten() } })
      const codes = parsed.data.rules.vatRates.map((v) => v.code)
      if (new Set(codes).size !== codes.length)
        return res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Codes de TVA en double" } })
      // Double regard: rules are saved by one user and verified, unchanged, by another. The
      // verifier therefore cannot be the last editor, and cannot alter the content in the
      // request that marks it verified (that would verify their own change).
      let expectedRevision = parsed.data.expectedRevision
      if (parsed.data.markVerified) {
        const current = await tenant(req).getFinancialRules()
        const { verified: _v, verifiedBy: _b, verifiedAt: _a, ...currentContent } = current?.rules ?? ({} as Partial<StoredFinancialRules["rules"]>)
        const reason = !current
          ? "no_saved_rules"
          : !current.updatedBy || current.updatedBy === req.principal!.id
            ? "same_user"
            : !isDeepStrictEqual(currentContent, parsed.data.rules)
              ? "content_changed"
              : null
        if (reason)
          return res.status(403).json({
            error: {
              code: "SECOND_APPROVER_REQUIRED",
              message: "Les règles doivent être enregistrées par un utilisateur, puis validées sans modification par un second",
              details: { reason },
            },
          })
        // Verify exactly the revision that was compared, whatever the client sent.
        if (expectedRevision !== undefined && expectedRevision !== current!.revision)
          return res.status(409).json({ error: { code: "REVISION_CONFLICT", message: "Les règles ont été modifiées entre-temps" } })
        expectedRevision = current!.revision
      }
      try {
        const saved = await tenant(req).saveFinancialRules({ ...parsed.data, expectedRevision, actorId: req.principal!.id })
        await tenant(req).audit({
          actorId: req.principal!.id,
          action: "financial_rules.updated",
          resourceType: "financial_rules",
          resourceId: req.principal!.organizationId,
          metadata: { revision: saved.revision, verified: saved.rules.verified },
        })
        return res.json(saved)
      } catch (error) {
        if (error instanceof RevisionConflictError)
          return res.status(409).json({ error: { code: "REVISION_CONFLICT", message: error.message } })
        throw error
      }
    },
  )
  app.use("/api", (_req, res) =>
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "Ressource introuvable" },
    }),
  )
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const { type, status } = (err ?? {}) as { type?: string; status?: number }
      if (type === "entity.parse.failed") return res.status(400).json({
          error: { code: "INVALID_JSON", message: "Corps JSON invalide" },
        })
      if (type === "entity.too.large") return res.status(413).json({
          error: { code: "PAYLOAD_TOO_LARGE", message: "Requête trop volumineuse" },
        })
      if (status && status >= 400 && status < 500) return res.status(status).json({
          error: { code: "BAD_REQUEST", message: "Requête invalide" },
        })
      req.log.error({ err }, "request failed")
      if (err instanceof multer.MulterError) return res.status(400).json({
          error: {
            code: "UPLOAD_ERROR",
            message:
              err.code === "LIMIT_FILE_SIZE"
                ? "Fichier trop volumineux"
                : "Import invalide",
          },
        })
      return res
        .status(500)
        .json({ error: { code: "INTERNAL_ERROR", message: "Erreur interne" } })
    },
  )
  return app
}

