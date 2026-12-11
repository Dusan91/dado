import { useCallback, useId, useState, type FormEvent } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { sr } from '../copy/sr-Latn'
import { civilDate, householdToday } from '../weekly/calendar'
import { AdminPanelStatus } from './AdminPanelStatus'
import { analyticsSelection, periodRange, periods, readAnalytics, type Analytics, type Counts, type Coverage, type Day, type Selection, type TaskResult } from './analytics'
import { CalendarDate, type Range } from './calendar'
import { useAdminPanel, type AdminPanelProps } from './useAdminPanel'
import './analytics.css'

const dateFormat = new Intl.DateTimeFormat('sr-Latn', { dateStyle: 'medium', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('sr-Latn', { month: 'long', timeZone: 'UTC' })
const deltaFormat = new Intl.NumberFormat('sr-Latn', { maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const weekdays = ['Po', 'Ut', 'Sr', 'Če', 'Pe', 'Su', 'Ne']

const dayLabels = {
  future: 'Budući dan',
  masked: sr.weekly.atFathers,
  zero_due: 'Nema planiranih obaveza',
  zero: 'Nijedna obaveza nije završena',
  progress: 'Deo obaveza je završen',
  success: 'Sve obaveze su završene',
}

function dayState(day: Day) {
  if (day.status !== 'due') return day.status
  if (day.done === 0) return 'zero'
  return day.done === day.due ? 'success' : 'progress'
}

function dayDescription(day: Day, includeCounts = true) {
  const label = dayLabels[dayState(day)]
  if (day.status === 'future' && day.masked) return `${label} · ${dayLabels.masked}`
  if (!includeCounts) return label
  if (day.status === 'masked') return day.due > 0
    ? `${label} · ${sr.weekly.credited}: ${day.done}/${day.due}`
    : `${label} · ${dayLabels.zero_due}`
  return day.status === 'due' ? `${label} · ${day.done}/${day.due}` : label
}

function dateSpan({ firstDate, lastDate }: Range) {
  const first = dateFormat.format(civilDate(firstDate))
  return firstDate === lastDate ? first : `${first} – ${dateFormat.format(civilDate(lastDate))}`
}

function rate({ done, due }: Counts) {
  return due ? 100 * done / due : null
}

function rateLabel(counts: Counts) {
  const value = rate(counts)
  return value === null ? sr.weekly.noProgress : `${Math.round(value)}%`
}

function coverageLabel(coverage: Coverage) {
  return coverage.elapsedThrough
    ? `Obračun: ${dateSpan({ ...coverage, lastDate: coverage.elapsedThrough })}`
    : 'Obračun: period još nije počeo'
}

function Metrics({ counts, successfulDays }: { counts: Counts; successfulDays?: number }) {
  return (
    <dl className="analytics-metrics">
      <div><dt>Završeno</dt><dd>{counts.done}</dd></div>
      <div><dt>Nezavršeno</dt><dd>{counts.due - counts.done}</dd></div>
      <div><dt>Uspešnost</dt><dd>{rateLabel(counts)}</dd></div>
      {successfulDays !== undefined && <div><dt>Uspešni dani</dt><dd>{successfulDays}</dd></div>}
    </dl>
  )
}

function WeekComparison({ data }: { data: Analytics }) {
  const week = data.buckets[0]
  const reference = data.comparison
  return (
    <section className="analytics-card">
      <h3>Poređenje nedelja</h3>
      <div className="analytics-grid">
        {[{ label: 'Izabrana nedelja', week }, { label: 'Uporedna nedelja', week: reference }].map(({ label, week }) => week && (
          <div key={label}>
            <h4>{label}</h4>
            <p>{dateSpan(week)}{week.partial && <> <strong className="analytics-badge">Nepotpuna nedelja</strong></>}</p>
            <p>{coverageLabel(week)}</p>
            <p><strong>{rateLabel(week)}</strong> · Završeno {week.done} od {week.due}</p>
          </div>
        ))}
      </div>
      <p>{reference?.percentagePointChange == null
        ? 'Promena nije dostupna bez obaveza za obračun u obe nedelje.'
        : `Promena u odnosu na uporednu nedelju: ${deltaFormat.format(reference.percentagePointChange)} procentnih poena.`}</p>
    </section>
  )
}

function Trend({ data, period }: { data: Analytics; period: Selection['period'] }) {
  const daily = period === 'day' || period === 'week'
  const rows = daily ? data.days.map((day) => ({
    ...day, firstDate: day.date, lastDate: day.date, note: dayDescription(day, false),
  })) : data.buckets.map((bucket) => ({
    ...bucket,
    note: bucket.partial ? `${period === 'month' ? 'Nepotpuna nedelja' : 'Nepotpun mesec'} · ${coverageLabel(bucket)}` : '',
  }))
  return (
    <section className="analytics-card">
      <h3>Trend izvršavanja</h3>
      <p>Udeo završenih obaveza po {daily ? 'danu' : period === 'month' ? 'nedelji' : 'mesecu'}.</p>
      <div className="analytics-chart" aria-hidden="true">
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={rows.map((row) => ({ date: row.firstDate, rate: rate(row) }))}
            accessibilityLayer={false} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--control-border)" vertical={false} />
            <XAxis dataKey="date" tickFormatter={(date: string) => dateFormat.format(civilDate(date))}
              minTickGap={20} tick={{ fill: 'currentColor' }} />
            <YAxis domain={[0, 100]} tickFormatter={(value: number) => `${value}%`}
              width={48} tick={{ fill: 'currentColor' }} />
            <Line dataKey="rate" type="linear" stroke="var(--primary)" strokeWidth={2}
              dot={{ r: 3, fill: 'var(--primary)' }} connectNulls={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <ul className="analytics-trend" aria-label="Vrednosti trenda po datumima">
        {rows.map((row) => (
          <li key={row.firstDate}>
            <div className="analytics-trend-label">
              <strong>{dateSpan(row)}</strong>
              <span>{rateLabel(row)}{row.due > 0 ? ` · ${row.done}/${row.due}` : ' · Nema obaveza za obračun'}</span>
            </div>
            {row.note && <small>{row.note}</small>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function HeatmapMonth({ days }: { days: Day[] }) {
  const monthId = useId()
  const [selected, setSelected] = useState(days[0].date)
  const active = days.find((day) => day.date === selected) ?? days[0]
  const first = civilDate(days[0].date)
  return (
    <div className="analytics-month">
      <h4 id={monthId}>{monthFormat.format(first)} {first.getUTCFullYear()}.</h4>
      <label className="analytics-day-picker">Datum
        <select aria-describedby={monthId} value={active.date} onChange={(event) => setSelected(event.currentTarget.value)}>
          {days.map(({ date }) => <option key={date} value={date}>{civilDate(date).getUTCDate()}.</option>)}
        </select>
      </label>
      <div className="analytics-calendar">
        {weekdays.map((day) => <span key={day} aria-hidden="true">{day}</span>)}
        {days.map((day, index) => {
          const date = civilDate(day.date)
          return (
            <button type="button" key={day.date}
              style={index === 0 ? { gridColumnStart: (date.getUTCDay() + 6) % 7 + 1 } : undefined}
              data-state={dayState(day)} aria-pressed={day.date === active.date}
              aria-label={`${dateFormat.format(date)} · ${dayDescription(day)}`}
              onClick={() => setSelected(day.date)}>{date.getUTCDate()}</button>
          )
        })}
      </div>
      <p className="analytics-day-detail" aria-live="polite"><CalendarDate value={active.date} /> · {dayDescription(active)}</p>
    </div>
  )
}

function Activity({ days }: { days: Day[] }) {
  const months = new Map<string, Day[]>()
  for (const day of days) {
    const key = day.date.slice(0, 7)
    const month = months.get(key)
    if (month) month.push(day)
    else months.set(key, [day])
  }
  const masked = days.filter((day) => day.masked)
  return (
    <section className="analytics-card">
      <h3>Kalendar aktivnosti</h3>
      <p>Izaberite datum da vidite njegov status i izvršenost.</p>
      <ul className="analytics-legend">
        {Object.entries(dayLabels).map(([state, label]) => (
          <li key={state}><span data-state={state} aria-hidden="true" />{label}</li>
        ))}
      </ul>
      <div className="analytics-grid analytics-activity-grid">
        {[...months].map(([month, dates]) => <HeatmapMonth key={month} days={dates} />)}
      </div>
      {masked.length > 0 && (
        <details>
          <summary>Dani sa statusom „Kod Oca”: {masked.length}</summary>
          <ul className="admin-date-list">
            {masked.map((day) => (
              <li key={day.date}><CalendarDate value={day.date} /> · {dayDescription(day)}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

function TaskHistory({ task, selection, ...props }: AdminPanelProps & { task: TaskResult; selection: Selection }) {
  const { sessionId, householdId } = props.access
  const load = useCallback((signal: AbortSignal) => readAnalytics({ sessionId, householdId }, selection, task.taskId, signal),
    [sessionId, householdId, selection, task.taskId])
  const panel = useAdminPanel(['analytics', selection, task.taskId], load, props)
  const data = panel.data
  return (
    <div className="analytics-history">
      <h4>Istorija: {task.label ?? 'Obaveza bez naziva'}</h4>
      <AdminPanelStatus panel={panel} />
      {data && (
        <ul className="analytics-results">
          {data.history.map((entry) => {
            const future = entry.date > data.today
            const states = [
              future && dayLabels.future,
              entry.masked && sr.weekly.atFathers,
              entry.scheduled ? future && sr.weekly.future : sr.weekly.unscheduled,
              !future && entry.scheduled && entry.completed !== null
                && (entry.completed ? (entry.masked ? sr.weekly.credited : sr.weekly.complete) : sr.weekly.incomplete),
            ].filter(Boolean)
            return (
              <li key={entry.date}>
                <span>
                  <CalendarDate value={entry.date} />
                  {(entry.icon || entry.label) && <> · {entry.icon && <span aria-hidden="true">{entry.icon} </span>}{entry.label}</>}
                </span>
                <strong>{states.join(' · ')}</strong>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function AnalyticsReport({ selection, data, ...props }: AdminPanelProps & { selection: Selection; data: Analytics }) {
  const [taskId, setTaskId] = useState('')
  const task = data.byTask.find((result) => result.taskId === taskId)
  return (
    <>
      <section className="analytics-card">
        <h3>Rezultati: {dateSpan(periodRange(selection.period, selection.date))}</h3>
        <p>Datum obračuna: <CalendarDate value={data.today} /> Planirane obaveze na dane „Kod Oca” do tog datuma računaju se kao završene. Budući dani i neplanirane obaveze se ne računaju.</p>
        <Metrics counts={data.totals} successfulDays={data.successfulDays} />
      </section>
      <section className="analytics-card">
        <h3>Niz uspešnih dana</h3>
        <p>Nizovi se računaju iz cele istorije domaćinstva.</p>
        <dl className="analytics-metrics">
          <div><dt>Trenutni niz</dt><dd>{data.currentStreak}</dd></div>
          <div><dt>Najduži niz</dt><dd>{data.longestStreak}</dd></div>
        </dl>
      </section>
      {selection.period === 'week' && <WeekComparison data={data} />}
      <Trend data={data} period={selection.period} />
      <section className="analytics-card">
        <h3>Rezultati po obavezi</h3>
        {data.byTask.length > 0 ? (
          <ul className="analytics-results">
            {data.byTask.map((result) => (
              <li key={result.taskId}>
                <button type="button" aria-expanded={result.taskId === task?.taskId}
                  onClick={() => setTaskId(result.taskId === taskId ? '' : result.taskId)}>
                  {result.icon && <span aria-hidden="true">{result.icon} </span>}{result.label ?? 'Obaveza bez naziva'}
                </button>
                <span>{rateLabel(result)} · Završeno {result.done} od {result.due} · Nezavršeno {result.due - result.done}</span>
                {result.taskId === task?.taskId && <TaskHistory {...props} key={task.taskId} task={task} selection={selection} />}
              </li>
            ))}
          </ul>
        ) : <p>U izabranom periodu nema planiranih obaveza.</p>}
      </section>
      <Activity days={data.days} />
    </>
  )
}

export function AdminAnalytics(props: AdminPanelProps) {
  const headingId = useId()
  const { sessionId, householdId, timeZone } = props.access
  const [selected, setSelection] = useState<Selection>()
  const [period, setPeriod] = useState<Selection['period']>('week')
  const [draftDate, setDraftDate] = useState<string>()
  const [message, setMessage] = useState('')
  const load = useCallback(async (signal: AbortSignal) => {
    const read = (selection: Selection) => readAnalytics({ sessionId, householdId }, selection, undefined, signal)
    if (selected) return { selection: selected, data: await read(selected) }

    // Use the device date only to obtain the server's household date.
    const probe: Selection = { period: 'week', date: householdToday(timeZone), compareDate: '' }
    const snapshot = await read(probe)
    const selection = { ...probe, date: snapshot.today }
    const sameWeek = periodRange('week', probe.date).firstDate === periodRange('week', selection.date).firstDate
    return { selection, data: sameWeek ? snapshot : await read(selection) }
  }, [sessionId, householdId, timeZone, selected])
  const panel = useAdminPanel(['analytics', selected], load, props)
  const selection = panel.data?.selection
  const date = selected?.date ?? selection?.date ?? ''
  const compareDate = selected?.compareDate ?? ''

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const date = String(values.get('date'))
    const compareDate = String(values.get('compareDate') ?? '')
    const parsed = analyticsSelection.safeParse({ period, date, compareDate })
    if (!parsed.success) {
      setMessage('Proverite izabrani period i datume.')
      return
    }
    setMessage('')
    setDraftDate(undefined)
    if (selected && period === selected.period && date === selected.date && compareDate === selected.compareDate) return
    setSelection(parsed.data)
  }

  return (
    <section className="admin-section admin-analytics" aria-labelledby={headingId} lang="sr-Latn">
      <h2 id={headingId}>Analitika</h2>
      <form className="admin-fields-row"
        data-app-refresh-blocked={period !== (selected?.period ?? 'week') || (draftDate ?? date) !== date ? '' : undefined}
        onSubmit={submit}>
        <label>Period
          <select name="period" data-app-refresh-managed value={period} onChange={(event) => setPeriod(event.target.value as Selection['period'])}>
            {Object.entries(periods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Datum u periodu
          <input name="date" type="date" min="0001-01-01" max="9999-12-31" required
            value={draftDate ?? date} onChange={(event) => setDraftDate(event.currentTarget.value)} />
        </label>
        {period === 'week' && (
          <label>Datum u uporednoj nedelji (opciono)
            <input name="compareDate" type="date" min="0001-01-01" max="9999-12-31" defaultValue={compareDate} />
          </label>
        )}
        <button type="submit">Prikaži rezultate</button>
        {message && <p role="alert">{message}</p>}
        {period === 'week' && <small>Bez uporednog datuma prikazuje se prethodna nedelja.</small>}
      </form>
      <AdminPanelStatus panel={panel} />
      {panel.data && (
        <AnalyticsReport {...props} {...panel.data}
          key={`${sessionId}/${householdId}/${panel.data.selection.period}/${panel.data.selection.date}/${panel.data.selection.compareDate}`} />
      )}
    </section>
  )
}
