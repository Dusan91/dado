import { sr } from '../copy/sr-Latn'
import { Mascot } from '../rewards/Mascot'
import { civilDate } from './calendar'
import { percentage, type Counts, type WeekCell, type WeekState } from './data'

const copy = sr.weekly
export const fullDate = new Intl.DateTimeFormat('sr-Latn', { dateStyle: 'long', timeZone: 'UTC' })

export function CompletionCell({ cell, pending, saving, past, onChange }: {
  cell: WeekCell
  pending?: boolean
  saving: boolean
  past: boolean
  onChange: (desired: boolean) => void
}) {
  if (!cell.scheduled) return <span className="cell-readonly">{copy.unscheduled}</span>
  if (!past) return <span className="cell-readonly">{copy.future}</span>
  if (cell.masked) {
    const credited = cell.completed === true
    return <input className="cell-masked-control" type="checkbox" checked={credited}
      aria-label={`${cell.label} · ${copy.atFathers}${credited ? ` · ${copy.credited}` : ''}`} disabled />
  }
  if (!cell.canEdit) {
    const result = cell.completed ? copy.complete : `${copy.incomplete} · ${copy.past}`
    return <span className="cell-readonly" data-complete={cell.completed === true}>{result}</span>
  }

  const checked = pending ?? cell.completed ?? false
  return (
    <label className="cell-control" data-complete={checked}>
      <input
        type="checkbox"
        aria-label={`${cell.label}, ${fullDate.format(civilDate(cell.date))}`}
        checked={checked}
        disabled={saving}
        onChange={({ currentTarget }) => onChange(currentTarget.checked)}
      />
      <span className="cell-check" aria-hidden="true">{checked ? '✓' : ''}</span>
      {pending !== undefined && <span className="cell-pending">{copy.pending}</span>}
    </label>
  )
}

export function Progress({ counts, label, provisional = false }: { counts: Counts; label: string; provisional?: boolean }) {
  const percent = percentage(counts)
  if (percent === null) return <span title={copy.noProgress}><span aria-hidden="true">—</span><span className="sr-only">{copy.noProgress}</span></span>

  return (
    <div className="week-progress">
      {provisional && <small>{copy.provisional}</small>}
      <strong>{percent}%</strong>
      <progress aria-label={provisional ? `${label} · ${copy.provisional}` : label} value={counts.done} max={counts.due} />
    </div>
  )
}

export function WeekViewStatus({ state, saving, saveIssue, refresh, loadingMessage, unavailableMessage, showMascot }: {
  state: WeekState | null | undefined
  saving: boolean
  saveIssue: WeekState['rejected'] | 'failed'
  refresh: () => void
  loadingMessage: string
  unavailableMessage: string
  showMascot?: boolean
}) {
  const online = state?.online ?? navigator.onLine
  const issue = saveIssue ?? state?.rejected
  const issueMessage = issue === 'failed' ? copy.saveFailed : issue === 'conflict' ? copy.conflict : copy.ineligible
  const unavailable = state?.week === null && !state.temporaryFailure ? unavailableMessage : copy.failed

  return (
    <>
      <div className="week-toolbar week-sync">
        <output className="week-status">
          {state !== null || !online ? <span className="status" data-online={online}>{online ? copy.online : copy.offline}</span> : null}
          {saving && <span>{copy.saving}</span>}
          {Boolean(state?.pendingCount) && <span>{copy.pending} ({state?.pendingCount})</span>}
          {online && state?.week && !saving && !state.pendingCount && !issue && !state.temporaryFailure && <span>{copy.synced}</span>}
        </output>
        <button type="button" disabled={saving} onClick={refresh}>{copy.refresh}</button>
      </div>
      {issue && <p role="alert" className="week-message">{issueMessage}</p>}
      {state?.temporaryFailure && <output className="week-message">{copy.temporaryFailure}</output>}
      {!state?.week || (showMascot && !online) ? (
        <div className={showMascot ? 'mascot-message' : undefined}>
          {showMascot && <Mascot mood={!online ? 'offline' : state === undefined ? 'loading' : 'empty'} />}
          {!state?.week && <output className="week-message">{state === undefined && online ? loadingMessage : unavailable}</output>}
        </div>
      ) : null}
    </>
  )
}
