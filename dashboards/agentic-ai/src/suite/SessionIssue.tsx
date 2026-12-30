// One message and one remedy per kind of failure (audit UX-02): an expired session asks to
// sign in again, a refused access to change profile, an unavailable source to retry.
import { failurePresentation, type ApiError } from "../apiErrors"

export type IssueActions = { onReconnect: () => void; onSwitchProfile: () => void; onRetry: () => void }

export function SessionIssue({ failure, onReconnect, onSwitchProfile, onRetry }: { failure: ApiError } & IssueActions) {
  const presentation = failurePresentation(failure)
  const act = presentation.action === "reconnect" ? onReconnect : presentation.action === "switch_profile" ? onSwitchProfile : onRetry
  return (
    <div className="suite-error session-issue" role="alert" aria-label={presentation.title} data-session-issue={failure.kind} data-session-code={failure.code ?? undefined}>
      <span>{failure.message}</span>
      <button type="button" onClick={act}>
        {presentation.actionLabel}
      </button>
    </div>
  )
}
