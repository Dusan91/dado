import { useCallback, useState, type FormEvent } from 'react'
import { adminAuth, AuthError } from '../auth/auth'
import { sr } from '../copy/sr-Latn'
import { orderedRange } from '../validation'
import { addDays, householdToday, mondayOf } from '../weekly/calendar'
import { completionRequestSchema, replayResultSchema } from '../weekly/data'
import { AdminPanelStatus } from './AdminPanelStatus'
import { calendarRangeSchema, calendarWrite, CalendarDate, type HistoryCell, type Range, type Task } from './calendar'
import { useAdminPanel, type AdminPanelProps, type AdminRetry } from './useAdminPanel'

function DateRangeForm({ range, onChange, disabled }: {
  range?: Range
  onChange: (range: Range) => void
  disabled: boolean
}) {
  const [message, setMessage] = useState('')
  const [firstDraft, setFirstDraft] = useState<string>()
  const [lastDraft, setLastDraft] = useState<string>()
  const firstDate = range?.firstDate ?? ''
  const lastDate = range && range.lastDate !== range.firstDate ? range.lastDate : ''
  const dirty = (firstDraft ?? firstDate) !== firstDate || (lastDraft ?? lastDate) !== lastDate

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const firstDate = String(data.get('firstDate'))
    const lastDate = String(data.get('lastDate')) || firstDate
    const parsed = orderedRange.safeParse({ firstDate, lastDate })
    if (!parsed.success) {
      setMessage(firstDate > lastDate ? 'Krajnji datum ne može biti pre početnog.' : 'Proverite unete datume.')
      return
    }
    setMessage('')
    setFirstDraft(undefined)
    setLastDraft(undefined)
    onChange(parsed.data)
  }

  return (
    <form className="admin-fields-row" data-app-refresh-blocked={dirty ? '' : undefined} onSubmit={submit}>
      <label>Od <input type="date" name="firstDate" value={firstDraft ?? firstDate} max="9999-12-31"
        required disabled={disabled} onChange={(event) => setFirstDraft(event.currentTarget.value)} /></label>
      <label>Do (opciono) <input type="date" name="lastDate" value={lastDraft ?? lastDate}
        max="9999-12-31" disabled={disabled} onChange={(event) => setLastDraft(event.currentTarget.value)} /></label>
      <button disabled={disabled}>Prikaži datume</button>
      {message && <p role="alert">{message}</p>}
    </form>
  )
}

function useCalendarRange(props: AdminPanelProps, retrySlot: AdminRetry, range?: Range, taskId?: string) {
  const { sessionId, householdId, timeZone } = props.access
  const { firstDate, lastDate } = range ?? {}
  const load = useCallback(async (signal: AbortSignal) => {
    const read = async (firstDate: string, lastDate: string) => {
      if (!orderedRange.safeParse({ firstDate, lastDate }).success) throw new AuthError('invalid_input')
      return calendarRangeSchema.parse(await adminAuth.calendarRpc(sessionId, 'read_admin_calendar_range', {
        p_household_id: householdId, p_first_date: firstDate, p_last_date: lastDate, ...(taskId && { p_task_id: taskId }),
      }, signal))
    }
    const probeStart = firstDate ?? householdToday(timeZone)
    const probeEnd = lastDate ?? probeStart
    const snapshot = await read(probeStart, probeEnd)
    const last = lastDate ?? snapshot.today
    const first = firstDate ?? (taskId ? mondayOf(last) : last)
    return {
      ...(first === probeStart && last === probeEnd ? snapshot : await read(first, last)),
      range: { firstDate: first, lastDate: last },
    }
  }, [sessionId, householdId, timeZone, firstDate, lastDate, taskId])
  return useAdminPanel(['calendar', firstDate, lastDate, taskId], load, props, retrySlot)
}

function DateSpan({ firstDate, lastDate }: Range) {
  return <><CalendarDate value={firstDate} />{lastDate !== firstDate && <> – <CalendarDate value={lastDate} /></>}</>
}

function heldRange(retrySlot: AdminRetry) {
  const [, firstDate, lastDate] = (retrySlot.getReview() ?? retrySlot.get())?.operation ?? []
  if (typeof firstDate === 'string' && typeof lastDate === 'string') return { firstDate, lastDate }
}

export function AdminDayStatus({ retrySlot, ...props }: AdminPanelProps & { retrySlot: AdminRetry }) {
  const [selectedRange, setRange] = useState(() => heldRange(retrySlot))
  const panel = useCalendarRange(props, retrySlot, selectedRange)
  const data = panel.data
  const range = data?.range ?? selectedRange

  function save(status: 'kod_oca' | null) {
    if (!data) return
    panel.submit(calendarWrite(props.access, data.revision, {
      kind: 'setDayStatus', payload: { ...data.range, status },
    }))
  }

  return (
    <section className="admin-section" aria-labelledby="admin-days-heading">
      <h2 id="admin-days-heading">Status dana</h2>
      <p>Status „Kod Oca” onemogućava izmene izvršenosti. Planirane obaveze na te datume računaju se kao završene kada taj dan nastupi. Prethodni unosi ostaju sačuvani.</p>
      <DateRangeForm range={range} onChange={setRange} disabled={panel.busy || panel.retry || panel.review} />
      <AdminPanelStatus panel={panel} />
      {data && range && (
        <>
          <h3>Izabrani datumi: <DateSpan {...range} /></h3>
          {data.maskedDates.length > 0
            ? <details open={range.firstDate === range.lastDate}>
                <summary>Dani sa statusom „Kod Oca”: {data.maskedDates.length}</summary>
                <ul className="admin-date-list">
                  {data.maskedDates.map((date) => <li key={date}><CalendarDate value={date} /></li>)}
                </ul>
              </details>
            : <p>Nijedan izabrani dan nema status „Kod Oca”.</p>}
          <div className="admin-actions">
            <button type="button" disabled={panel.disabled} onClick={() => save('kod_oca')}>Postavi „Kod Oca” za izabrane datume</button>
            <button type="button" disabled={panel.disabled || !data.maskedDates.length} onClick={() => save(null)}>Ukloni „Kod Oca” za izabrane datume</button>
          </div>
        </>
      )}
    </section>
  )
}

function cellStatus(cell: HistoryCell, today: string) {
  if (cell.masked) {
    const status = !cell.scheduled ? sr.weekly.unscheduled
      : cell.date > today ? sr.weekly.future : sr.weekly.credited
    return `${sr.weekly.atFathers} · ${status}`
  }
  if (!cell.scheduled) return sr.weekly.unscheduled
  if (cell.date > today) return sr.weekly.future
  return cell.completed ? sr.weekly.complete : sr.weekly.incomplete
}

function historyPage(range: Range, firstDate: string): Range {
  const lastDate = firstDate >= '9999-12-01' ? range.lastDate : [addDays(firstDate, 30), range.lastDate].sort()[0]
  return { firstDate, lastDate }
}

export function AdminTaskHistory({ task, retrySlot, ...props }: AdminPanelProps & { task: Task; retrySlot: AdminRetry }) {
  const { sessionId, householdId } = props.access
  const [selectedRange, setRange] = useState(() => heldRange(retrySlot))
  const [selectedPageStart, setPageStart] = useState<string>()
  const requestedPage = selectedRange && historyPage(selectedRange, selectedPageStart ?? selectedRange.firstDate)
  const panel = useCalendarRange(props, retrySlot, requestedPage, task.id)
  const data = panel.data
  const page = data?.range
  const range = selectedRange ?? page
  const navigationDisabled = panel.busy || panel.retry || panel.review

  function correct(cell: HistoryCell, desired: boolean) {
    const operationId = crypto.randomUUID()
    const valid = completionRequestSchema.safeParse({
      householdId, taskId: task.id, date: cell.date, desired, observedToken: cell.token, operationId,
    }).success
    const args = {
      p_household_id: householdId, p_task_id: task.id, p_date: cell.date,
      p_desired: desired, p_observed_token: cell.token, p_operation_id: operationId,
    }
    panel.submit({
      run: async () => {
        if (!valid) throw new AuthError('invalid_input')
        const result = replayResultSchema.parse(await adminAuth.calendarRpc(sessionId, 'set_completion', args))
        if (result.status !== 'committed') throw new AuthError(result.status)
        if (result.value !== desired) throw new AuthError('unexpected_receipt')
      },
      success: 'Ispravka je sačuvana.',
      configurationUnavailable: 'Ispravka nije sačuvana jer profil deteta nije podešen.',
      retryable: true,
    })
  }

  return (
    <section className="admin-section" aria-labelledby="admin-history-heading">
      <h2 id="admin-history-heading">Istorija izvršavanja</h2>
      <h3>{task.label ?? 'Izabrana obaveza'}</h3>
      <p>Ispravke su dostupne za planirane obaveze do danas, osim za dane sa statusom „Kod Oca”.</p>
      <DateRangeForm range={range} disabled={navigationDisabled} onChange={(value) => {
        setRange(value)
        setPageStart(value.firstDate)
      }} />
      <AdminPanelStatus panel={panel} />
      {data && page && range && (
        <>
          <h3>Prikazani datumi: <DateSpan {...page} /></h3>
          <div className="admin-actions">
            <button type="button" disabled={navigationDisabled || page.firstDate === range.firstDate} onClick={() => setPageStart(addDays(page.firstDate, -31))}>Prethodni datumi</button>
            <button type="button" disabled={navigationDisabled || page.lastDate === range.lastDate} onClick={() => setPageStart(addDays(page.lastDate, 1))}>Sledeći datumi</button>
          </div>
          <ul className="admin-list">
            {data.history.map((cell) => (
              <li key={cell.date}>
                <h3><CalendarDate value={cell.date} /></h3>
                {cell.label && <p><span aria-hidden="true">{cell.icon} </span>{cell.label}</p>}
                <p>{cellStatus(cell, data.today)}</p>
                {cell.canEdit && (
                  <form className="admin-fields-row" key={cell.token} onSubmit={(event) => {
                    event.preventDefault()
                    correct(cell, new FormData(event.currentTarget).get('desired') === 'true')
                  }}>
                    <label>Izvršenost <select name="desired" defaultValue={String(cell.completed)} disabled={panel.disabled}>
                      <option value="true">{sr.weekly.complete}</option>
                      <option value="false">{sr.weekly.incomplete}</option>
                    </select></label>
                    <button disabled={panel.disabled}>Sačuvaj ispravku</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
