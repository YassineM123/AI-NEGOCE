import { platformContextSchema, analyticsOverviewSchema, type PlatformContext, type AnalyticsOverview } from "../../../shared/contracts/analytics-platform"
import { ApiError, contractFailure, describedFailure, toApiError } from "./apiErrors"
import { isIsoDate } from "./suite/period"

export { ApiError }
/**
 * fetch that reports a failure as an ApiError: expired session (401), refused access (403)
 * or unavailable source (5xx, rate limit, unreachable server). An aborted call is rethrown as is.
 */
async function request(subject: string, url: string, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error
    throw toApiError(error, subject)
  }
  // The body of a refusal names its cause (unknown agency, invalid period): it is read, never shown raw.
  if (!response.ok) throw describedFailure(subject, response.status, await response.json().catch(() => null))
  return response
}

export type RevenueOpportunity = {
  customerId: string
  customerName: string
  agency: string
  state: "growing" | "declining" | "dormant" | "new"
  priorityScore: number
  reason: string
  metrics: {
    currentRevenueTnd: number
    previousRevenueTnd: number
    growthPercent: number | null
    lastPurchase: string | null
    currentMargin: { amount: number | null; coverage: string }
  }
  proposedAction: { type: string; status: "draft_only"; requiresHumanApproval: true }
  evidence: { invoiceIds: string[]; invoiceCount: number }
  warnings: string[]
}
export type RevenueResult = {
  agent: "revenue_growth"
  status: "ok" | "no_data"
  executionMode: "read_only"
  snapshot: {
    asOf: string
    source: string
    scope: string[] | "*"
    period?:{from:string|null;to:string|null}
    current: { from: string; to: string }
    previous: { from: string; to: string }
  }
  analysis: {
    customersAnalyzed: number; opportunitiesFound: number; returned: number
    stableCustomers?: number
    byState?: { growing: number; declining: number; dormant: number; new: number }
  }
  thresholds?: { windowDays: number; dormantDays: number; minChangePercent: number; minChangeTnd?: number; status: string }
  opportunities: RevenueOpportunity[]
  warnings: string[]
  decisionSupport?:Record<string,unknown>
}

// This is the existing server contract. No fake backend is called and no secrets are persisted.
const API_BASE = (import.meta.env.VITE_AGENTIC_API_BASE || "").replace(/\/$/, "")

export async function createLocalDemoSession(identity = "admin", signal?: AbortSignal): Promise<string> {
  const res = await request("session de démonstration locale", API_BASE + "/api/v1/auth/dev-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identity }),
    signal,
  })
  const session: unknown = await res.json()
  if (!session || typeof session !== "object") throw new Error("Session de développement invalide")
  const data = session as Record<string, unknown>
  const token = typeof data.token === "string" ? data.token
    : typeof data.accessToken === "string" ? data.accessToken
    : typeof data.access_token === "string" ? data.access_token
    : undefined
  if (!token) throw new Error("Aucun jeton dans la réponse de session")
  return token
}

export async function fetchPlatformContext(token: string, signal?: AbortSignal): Promise<PlatformContext> {
  const res = await request("contexte de la plateforme", API_BASE + "/api/v1/platform/context", {
    headers: { Authorization: "Bearer " + token },
    signal,
  })
  const parsed = platformContextSchema.safeParse(await res.json())
  if (!parsed.success) throw contractFailure("contexte de la plateforme")
  return parsed.data
}

/**
 * Data cut-off of the dataset the session may read, from the lightweight BI overview.
 * The default period is anchored on it; the platform context does not carry it yet.
 */
export async function fetchSnapshotAsOf(token: string, signal?: AbortSignal): Promise<string> {
  const res = await request("date d'arrêté", API_BASE + "/api/v1/bi/overview", {
    headers: { Authorization: "Bearer " + token },
    signal,
  })
  const body: unknown = await res.json()
  const asOf = (body as { metadata?: { asOf?: unknown } } | null)?.metadata?.asOf
  if (!isIsoDate(asOf)) throw contractFailure("date d'arrêté")
  return asOf
}

export type SessionIdentity = { name: string; organization: string }
/** Display name and organization of the signed-in principal; the platform context only carries identifiers. */
export async function fetchSessionIdentity(token: string, signal?: AbortSignal): Promise<SessionIdentity> {
  const res = await request("identité de la session", API_BASE + "/api/v1/me", {
    headers: { Authorization: "Bearer " + token },
    signal,
  })
  const body = (await res.json()) as { name?: unknown; organization?: { name?: unknown } } | null
  const name = body?.name, organization = body?.organization?.name
  if (typeof name !== "string" || !name || typeof organization !== "string" || !organization) throw contractFailure("identité de la session")
  return { name, organization }
}

export type { PlatformContext, AnalyticsOverview }

export type SharedFilters = { agency: string; from: string; to: string }
export type DataScienceSelection={kind:"stock"|"cash"|"customer"|"affinity"|"profit"|"supplier"|"purchase_price"|"forecast";agency:string;keys:string[]}
export async function createDataScienceMission(token:string,filters:SharedFilters,snapshotId:string,selection:DataScienceSelection){
  const res=await fetch(API_BASE+"/api/v1/agentic/workspace/missions/from-data-science",{
    method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
    body:JSON.stringify({snapshotId,viewAgency:filters.agency,from:filters.from||undefined,to:filters.to||undefined,selection}),
  })
  const body=await res.json().catch(()=>null)
  if(!res.ok)throw new Error(body?.error?.message||"Mission non créée (HTTP "+res.status+")")
  if(typeof body?.mission?.id!=="string"||typeof body.created!=="boolean"||body.erpWrites!==0)throw new Error("Réponse de mission invalide")
  return {missionId:body.mission.id as string,created:body.created as boolean}
}
export async function fetchSharedOverview(
  token: string, filters: SharedFilters, signal?: AbortSignal,
): Promise<AnalyticsOverview> {
  const q = new URLSearchParams({ from: filters.from, to: filters.to })
  if (filters.agency !== "all") q.set("agency", filters.agency)
  const response = await request("source analytique commune", API_BASE + "/api/v1/analytics/overview?" + q, {
    headers: { Authorization: "Bearer " + token },
    signal,
  })
  const parsed = analyticsOverviewSchema.safeParse(await response.json())
  if (!parsed.success) throw contractFailure("source analytique commune")
  return parsed.data
}

export async function fetchRevenueGrowth(
  token: string,
  agency: string,
  signal?: AbortSignal,
  period?:{from?:string;to?:string},
): Promise<RevenueResult> {
  const params = new URLSearchParams({ windowDays: "90", dormantDays: "90", limit: "20" })
  if (agency !== "all") params.set("agency", agency)
  if(period?.from)params.set("from",period.from)
  if(period?.to)params.set("to",period.to)
  const res = await request(
    "rapport Revenue Growth",
    API_BASE + "/api/v1/agentic/revenue-growth/opportunities?" + params.toString(),
    { headers: { Authorization: "Bearer " + token }, signal },
  )
  const body: unknown = await res.json()
  if (!body || typeof body !== "object" || (body as { agent?: string }).agent !== "revenue_growth") {
    throw contractFailure("rapport Revenue Growth")
  }
  return body as RevenueResult
}

export type SpecialistAgent = "finance" | "supply" | "strategy"
export type SpecialistReport = {
  agent: string
  status: "ok" | "no_data"
  executionMode: "read_only"
  snapshot: { asOf: string; source: string; scope: string[] | "*"; currency: "TND";
    period?:{from:string|null;to:string|null} }
  metrics: Record<string, number | null>
  findings: Array<{
    id: string
    title: string
    priority: "high" | "medium" | "low"
    explanation: string
    evidence: Array<{ type: string; id: string; agency: string }>
    action: { type: string; status: "draft_only"; requiresHumanApproval: true }
    /** Amount the finding bears on, null when the server could not measure one; the basis names what it measures. */
    amountAtStakeTnd?: number | null
    amountAtStakeBasis?: string
  }>
  scenarios: Array<{ id: string; label: string; assumption: string; valueTnd: number | null }>
  decisionSupport?:Record<string,unknown>
  warnings: string[]
}
export type DirectorReport = {
  director: "ai_director"
  orchestrationMode: "deterministic_read_only"
  status: "ok" | "no_data"
  objective: string
  snapshot: { asOf: string; source: string; scope: string[] | "*";
    period?:{from:string|null;to:string|null} }
  plan: Array<{ step: number; agent: string; action: string; status: string }>
  sections: Array<{
    agent: string; status: string;
    metrics: Record<string, number | null>
    findings: SpecialistReport["findings"]
    warnings: string[]
  }>
  highlights: Array<SpecialistReport["findings"][number] & { agent: string }>
  summary: { agentsInvoked: number; totalFindings: number; requiresHumanReview: boolean; erpWrites: number }
  decisionReadiness?:{
    status:"human_validation_required";policyVersion:string;
    snapshot:{asOf:string;revision:number|null;source:string;scope:string[]|"*";period:{from?:string;to?:string}};
    assessed:number;readyForErpExecution:0;
    entries:Array<{
      agent:string;findingId:string;action:string;status:"blocked_pending_verification";
      blockers:string[];evidenceIds:string[];
      checks:Array<{name:string;verified:boolean;detail:string}>;
      requiresHumanApproval:true;erpWrites:0;
    }>;
    warnings:string[];
  }
  decisionDossier?:{
    status:string;dataAsOf:string;source:string;snapshotRevision:number|null
    domainCoverage:Array<{agent:string;status:string;findings:number;evidenceCount:number;limitations:string[]}>
    unresolvedDependencies:string[];nextStep:string
    /** Proposal lines of the dossier, each with its amount at stake when the server measures one (audit AG-09). */
    proposals?:Array<{agent:string;action:string;priority:string;title:string;
      evidence:Array<{type:string;id:string;agency:string}>;requiresHumanApproval:boolean;
      amountAtStakeTnd?:number|null;amountAtStakeBasis?:string}>
  }
  warnings: string[]
}
const SPECIALIST_PATHS: Record<SpecialistAgent,string> = {
  finance:"/api/v1/agentic/financial-strategy/analysis",
  supply:"/api/v1/agentic/supply-chain/recommendations",
  strategy:"/api/v1/agentic/business-strategy/scenarios",
}
const SPECIALIST_NAMES: Record<SpecialistAgent,string> = {
  finance:"Financial Strategy",supply:"Supply Chain Intelligence",strategy:"Business Strategy",
}
export async function fetchSpecialistReport(
  token: string, agent: SpecialistAgent, agency: string, signal?:AbortSignal,
  period?:{from?:string;to?:string},
): Promise<SpecialistReport> {
  const params = new URLSearchParams({limit:"20"})
  if (agency !== "all") params.set("agency",agency)
  if(period?.from)params.set("from",period.from)
  if(period?.to)params.set("to",period.to)
  const response = await request("rapport " + SPECIALIST_NAMES[agent], API_BASE + SPECIALIST_PATHS[agent] + "?" + params, {
    headers:{Authorization:"Bearer " + token},signal,
  })
  const report = await response.json() as SpecialistReport
  if (report.executionMode !== "read_only" || !Array.isArray(report.findings)) throw contractFailure("rapport " + SPECIALIST_NAMES[agent])
  return report
}
export async function fetchDirectorReport(
  token: string, objective: string, agency: string, signal?:AbortSignal,
  period?:{from?:string;to?:string},
): Promise<DirectorReport> {
  const response = await request("investigation AI Director", API_BASE + "/api/v1/agentic/ai-director/investigate", {
    method:"POST",
    headers:{Authorization:"Bearer " + token,"Content-Type":"application/json"},
    body:JSON.stringify({objective,...(agency==="all"?{}:{agency}),
      ...(period?.from?{from:period.from}:{}),...(period?.to?{to:period.to}:{})}),
    signal,
  })
  const report = await response.json() as DirectorReport
  if (report.orchestrationMode !== "deterministic_read_only") throw contractFailure("investigation AI Director")
  return report
}

/** Persist a new Director mission only after the user explicitly requests reinvestigation. */
export async function createReinvestigation(
  token:string,filters:SharedFilters,expectedSnapshotId:string,
):Promise<{missionId:string;findings:number;approvalId:string|null;sourceSnapshotId:string}>{
  if(filters.agency==="all")throw new Error("Sélectionnez une agence avant de créer un dossier.")
  const current=await fetchSharedOverview(token,filters)
  if(current.snapshotId!==expectedSnapshotId)
    throw new Error("Le snapshot a encore changé. Rafraîchissez les trois plateformes avant de relancer l'analyse.")
  if(current.snapshot.storage!=="postgres"||!current.snapshot.isSynthetic)
    throw new Error("Ce parcours est réservé au dataset PostgreSQL synthétique.")
  const path=API_BASE+"/api/v1/agentic/workspace/missions"
  const response=await fetch(path,{
    method:"POST",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({agency:filters.agency,agent:"director",
      title:"Nouvelle analyse après révision "+current.snapshot.revision,
      objective:"Réévaluer ventes, risques financiers, disponibilité des stocks et stratégie après actualisation des données",
      from:filters.from,to:filters.to}),
  })
  if(!response.ok)throw new Error("Impossible de créer un dossier de décision (HTTP "+response.status+").")
  const created=await response.json() as {mission:{id:string;version:number}}
  const executed=await fetch(path+"/"+encodeURIComponent(created.mission.id)+"/run",{
    method:"POST",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({expectedVersion:created.mission.version}),
  })
  if(!executed.ok)throw new Error("Dossier créé, mais analyse non terminée. Ouvrez le Centre de missions : "+created.mission.id)
  const result=await executed.json() as {mission:{lastRun?:{findings:number}};approval?:{id:string}|null}
  return {missionId:created.mission.id,findings:result.mission.lastRun?.findings??0,
    approvalId:result.approval?.id??null,sourceSnapshotId:current.snapshotId}
}

