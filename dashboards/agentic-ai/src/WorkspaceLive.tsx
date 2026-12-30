// Server state of the Agentic workspace for a connected session. The illustrative missions,
// decisions, alerts and audit rows of the disconnected demo must never stand in for it:
// once a session is open, these pages show what the backend holds, including "nothing yet".
import { useEffect, useState, type ReactNode } from "react"

const API = (import.meta.env.VITE_AGENTIC_API_BASE || "").replace(/\/$/, "")
const WORKSPACE = API + "/api/v1/agentic/workspace"

export type LiveMission = { id: string; agency: string; agent: string; title: string; status: string; createdAt: string; updatedAt: string }
export type LiveApproval = { id: string; missionId: string; agency: string; agent: string; status: string; summary: string; createdAt: string }
export type LiveNotification = { id: string; agency: string; kind: string; title: string; message: string; createdAt: string; missionId: string | null }
export type LiveSignal = { id: string; agency: string; severity: string; title: string; acknowledgedAt: string | null }
export type LiveAuditEvent = { actorId: string; action: string; resourceType: string; resourceId: string; createdAt: string }

export type LiveWorkspace = {
  loaded: boolean
  error: string
  missions: LiveMission[]
  approvals: LiveApproval[]
  notifications: LiveNotification[]
  unread: number
  signals: LiveSignal[]
  /** null when the profile may not read the audit trail (administrators only). */
  audit: LiveAuditEvent[] | null
  llm: { configured: boolean; provider: string } | null
}

const EMPTY: LiveWorkspace = { loaded: false, error: "", missions: [], approvals: [], notifications: [], unread: 0, signals: [], audit: null, llm: null }

const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

/**
 * `detailed` is true only on the pages that display these lists. Elsewhere a single status
 * call is made: the local API allows 120 requests a minute, shared with every dashboard.
 */
export function useWorkspaceLive(token: string | null, refresh: number, detailed: boolean, access: { reviewer: boolean; globalAdmin: boolean } = { reviewer: true, globalAdmin: true }): LiveWorkspace {
  const [state, setState] = useState<LiveWorkspace>(EMPTY)
  const { reviewer, globalAdmin } = access
  useEffect(() => {
    setState(EMPTY)
    if (!token) return
    const controller = new AbortController()
    const get = async (url: string) => {
      const response = await fetch(url, { headers: { Authorization: "Bearer " + token }, signal: controller.signal })
      return { status: response.status, body: response.ok ? ((await response.json()) as Record<string, unknown>) : null }
    }
    const skipped = Promise.resolve({ status: 0, body: null as Record<string, unknown> | null })
    // Approvals and signals are served to administrators and managers, the audit trail to the
    // administrator of the organisation: a profile that cannot read a list does not request it,
    // and its absence is not reported as a failure of the workspace (audits AG-05 and UX-05).
    const lists = detailed
      ? [get(WORKSPACE + "/missions"), reviewer ? get(WORKSPACE + "/approvals") : skipped, get(WORKSPACE + "/notifications"), reviewer ? get(WORKSPACE + "/signals") : skipped, globalAdmin ? get(API + "/api/v1/administration") : skipped]
      : [skipped, skipped, skipped, skipped, skipped]
    Promise.all([get(WORKSPACE + "/status"), ...lists])
      .then(([status, missions, approvals, notifications, signals, administration]) => {
        if (controller.signal.aborted) return
        const failed = detailed ? [missions, ...(reviewer ? [approvals, signals] : []), notifications].find((r) => !r.body) : undefined
        setState({
          loaded: detailed,
          error: failed ? "Espace de travail Agentic indisponible (HTTP " + failed.status + ")" : "",
          missions: list<LiveMission>(missions.body?.missions),
          approvals: list<LiveApproval>(approvals.body?.approvals),
          notifications: list<LiveNotification>(notifications.body?.notifications),
          unread: typeof notifications.body?.unread === "number" ? notifications.body.unread : 0,
          signals: list<LiveSignal>(signals.body?.signals),
          audit: administration.body ? list<LiveAuditEvent>(administration.body.events) : null,
          llm: status.body ? { configured: status.body.llmConfigured === true, provider: String(status.body.llmProvider ?? "unconfigured") } : null,
        })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ ...EMPTY, loaded: true, error: error instanceof Error ? error.message : "Espace de travail indisponible" })
      })
    return () => controller.abort()
  }, [token, refresh, detailed, reviewer, globalAdmin])
  return state
}

export const pendingApprovals = (live: LiveWorkspace) => live.approvals.filter((a) => a.status === "pending")
export const openSignals = (live: LiveWorkspace) => live.signals.filter((s) => !s.acknowledgedAt)
export const missionsOf = (live: LiveWorkspace, agent: string) => live.missions.filter((m) => m.agent === agent)

const AGENT_LABEL: Record<string, string> = {
  revenue_growth: "Revenue Growth",
  financial_strategy: "Financial Strategy",
  supply_chain_intelligence: "Supply Chain Intelligence",
  business_strategy: "Business Strategy",
  director: "AI Director",
}
const MISSION_STATUS: Record<string, string> = {
  draft: "Brouillon",
  in_progress: "En cours",
  awaiting_approval: "En attente d'approbation",
  reviewed: "Revue",
  cancelled: "Annulée",
}
const when = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })
}
const agentLabel = (agent: string) => AGENT_LABEL[agent] ?? agent.replaceAll("_", " ")

function Nothing({ children }: { children: ReactNode }) {
  return <p className="muted-text live-empty">{children}</p>
}

export function LiveMissions({ missions, onOpen, empty }: { missions: LiveMission[]; onOpen: () => void; empty: string }) {
  if (!missions.length) return <Nothing>{empty}</Nothing>
  return (
    <div className="table-scroll" data-live="missions">
      <table>
        <thead>
          <tr>
            <th>Mission</th>
            <th>Agent</th>
            <th>Agence</th>
            <th>État</th>
            <th>Mise à jour</th>
          </tr>
        </thead>
        <tbody>
          {missions.slice(0, 8).map((m) => (
            <tr key={m.id} className="clickable-row" onClick={onOpen}>
              <td>
                <b>{m.title}</b>
              </td>
              <td>{agentLabel(m.agent)}</td>
              <td>{m.agency}</td>
              <td>{MISSION_STATUS[m.status] ?? m.status}</td>
              <td>{when(m.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function LiveApprovals({ approvals, onOpen }: { approvals: LiveApproval[]; onOpen: () => void }) {
  if (!approvals.length) return <Nothing>Aucune approbation en attente sur le serveur.</Nothing>
  return (
    <div data-live="approvals">
      {approvals.slice(0, 5).map((a) => (
        <button key={a.id} type="button" className="alert-inline" onClick={onOpen}>
          <span>
            <b>{a.summary}</b>
            <small>
              {agentLabel(a.agent)} · {a.agency} · {when(a.createdAt)}
            </small>
          </span>
        </button>
      ))}
    </div>
  )
}

export function LiveNotifications({ notifications }: { notifications: LiveNotification[] }) {
  if (!notifications.length) return <Nothing>Aucune notification enregistrée sur le serveur.</Nothing>
  return (
    <div className="table-scroll" data-live="notifications">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Agence</th>
            <th>Notification</th>
          </tr>
        </thead>
        <tbody>
          {notifications.slice(0, 10).map((n) => (
            <tr key={n.id}>
              <td>{when(n.createdAt)}</td>
              <td>{n.agency}</td>
              <td>
                <b>{n.title}</b>
                <span className="cell-secondary">{n.message}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function LiveAudit({ events }: { events: LiveAuditEvent[] | null }) {
  if (events === null) return <Nothing>Le journal d'audit du serveur est réservé aux administrateurs.</Nothing>
  if (!events.length) return <Nothing>Aucun événement journalisé pour cette organisation.</Nothing>
  return (
    <div className="table-scroll" data-live="audit">
      <table>
        <thead>
          <tr>
            <th>Date / heure</th>
            <th>Action</th>
            <th>Acteur</th>
            <th>Objet</th>
            <th>Référence</th>
          </tr>
        </thead>
        <tbody>
          {events.slice(0, 50).map((e, index) => (
            <tr key={e.createdAt + e.action + e.resourceId + index}>
              <td>{when(e.createdAt)}</td>
              <td>{e.action}</td>
              <td>{e.actorId}</td>
              <td>{e.resourceType}</td>
              <td>{e.resourceId}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
