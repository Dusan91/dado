import { useEffect, useRef, useState } from 'react'
import { sr } from '../copy/sr-Latn'
import { Mascot } from '../rewards/Mascot'
import { Celebration, DayStar, Rewards } from '../rewards/Rewards'
import { addDays, civilDate, householdToday, mondayOf } from './calendar'
import { cellKey, type WeekCell, type WeeklyData, type WeekSnapshot, type WeekState } from './data'
import { CompletionCell, fullDate, Progress, WeekViewStatus } from './WeekViewControls'
import { useWeekView } from './useWeekView'

const copy = sr.weekly
const weekday = new Intl.DateTimeFormat('sr-Latn', { weekday: 'short', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat('sr-Latn', { day: 'numeric', month: 'numeric', timeZone: 'UTC' })

function WeekTable({ week, pending, provisionalDates, saving, onChange }: {
  week: WeekSnapshot
  pending: WeekState['pending']
  provisionalDates: readonly string[]
  saving: boolean
  onChange: (taskId: string, cell: WeekCell, desired: boolean) => void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const todayHeader = useRef<HTMLTableCellElement>(null)
  useEffect(() => {
    if (!scroll.current || !todayHeader.current) return
    const overflow = todayHeader.current.getBoundingClientRect().right - scroll.current.getBoundingClientRect().right
    if (overflow > 0) scroll.current.scrollLeft += Math.ceil(overflow)
  }, [week.monday, week.today])

  return (
    <>
      <p id="week-scroll-hint" className="week-scroll-hint">{copy.scroll}</p>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The overflow region needs keyboard focus for horizontal scrolling. */}
      <section className="week-scroll" ref={scroll} aria-labelledby="week-range" aria-describedby="week-scroll-hint" tabIndex={0}>
        <table className="week-table" aria-labelledby="week-range">
          <thead>
            <tr>
              <th scope="col" className="week-sticky">{copy.task}</th>
              {week.columns.map(({ date, masked }) => (
                <th key={date} scope="col" data-today={date === week.today} data-masked={masked} ref={date === week.today ? todayHeader : null}>
                  <time dateTime={date} aria-current={date === week.today ? 'date' : undefined}>
                    <span className="week-weekday">{weekday.format(civilDate(date))}</span>
                    {shortDate.format(civilDate(date))}
                  </time>
                  {date === week.today && <span className="week-badge week-today">{copy.today}</span>}
                  {masked && <span className="week-badge week-mask">{copy.atFathers}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {week.rows.map((row) => (
              <tr key={row.id}>
                <th className="week-sticky" scope="row"><span aria-hidden="true">{row.icon}</span> {row.label}</th>
                {row.cells.map((cell) => (
                  <td key={cell.date} data-today={cell.date === week.today} data-masked={cell.masked}>
                    <CompletionCell
                      cell={cell}
                      pending={pending[cellKey(row.id, cell.date)]}
                      saving={saving}
                      past={cell.date <= week.today}
                      onChange={(desired) => onChange(row.id, cell, desired)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th className="week-sticky" scope="row">{copy.dailyProgress}</th>
              {week.columns.map(({ date, masked, counts }) => (
                <td key={date} data-today={date === week.today} data-masked={masked}>
                  <Progress counts={counts} label={`${copy.dailyProgress}, ${fullDate.format(civilDate(date))}`} provisional={provisionalDates.includes(date)} />
                  {date <= week.today && counts.due > 0 && week.rewards.starDates.includes(date) && <DayStar />}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </section>
      {week.rows.length === 0 && <div className="mascot-message"><Mascot mood="empty" /><p>{copy.empty}</p></div>}
    </>
  )
}

export function WeeklyOverview({ data, label }: { data: WeeklyData; label?: string }) {
  const [anchor, setAnchor] = useState<string | null>(null)
  const { state, celebration, saving, saveIssue, refresh, changeCompletion } = useWeekView(data, anchor)
  const week = state?.week
  const provisionalDates = state?.provisionalDates ?? []
  const provisional = provisionalDates.length > 0
  const monday = week?.monday ?? anchor ?? mondayOf(state?.today ?? householdToday())
  const range = fullDate.formatRange(civilDate(monday), civilDate(addDays(monday, 6)))
  const today = week?.columns.find(({ date }) => date === week.today)
  const mood = week && (week.rewards.weeklyAchievement || week.rewards.starDates.includes(week.today)) ? 'happy'
    : today && (today.masked || today.counts.due === 0) ? 'empty'
    : (today?.counts.done ?? week?.counts.done ?? 0) > 0 ? 'encouraging' : 'ready'
  return (
    <section className="week-card" aria-labelledby="week-range">
      <div className="week-toolbar">
        <div>
          {label && <p className="week-demo">{label}</p>}
          <h2 id="week-range">{range}</h2>
        </div>
        <div className="week-actions">
          <button type="button" aria-label={copy.previous} disabled={saving} onClick={() => setAnchor(addDays(monday, -7))}>‹</button>
          <button type="button" disabled={saving} onClick={() => {
            if (anchor === null) void refresh()
            else setAnchor(null)
          }}>{copy.current}</button>
          <button type="button" aria-label={copy.next} disabled={saving} onClick={() => setAnchor(addDays(monday, 7))}>›</button>
        </div>
      </div>
      <WeekViewStatus
        state={state}
        saving={saving}
        saveIssue={saveIssue}
        refresh={refresh}
        loadingMessage={copy.refreshing}
        unavailableMessage={copy.unavailable}
        showMascot
      />
      <Celebration event={celebration} />
      {week && state && (
        <>
          <div className="week-summary week-summary-with-mascot">
            <div>
              <h3>{copy.weeklyProgress}</h3>
            <Progress counts={week.counts} label={copy.weeklyProgress} provisional={provisional} />
              {provisional && week.counts.due > 0 ? <p>{copy.provisionalDetails}</p>
                : state.pendingCount > 0 && <p>{copy.confirmed}</p>}
              {today && !today.masked && today.counts.done < today.counts.due && (
                <p>{today.counts.done > 0 ? sr.daily.progressEncouragement : sr.daily.encouragement}</p>
              )}
            </div>
            {state.online && week.rows.length > 0 && (
              <Mascot key={celebration?.operationId ?? 'weekly-mascot'} mood={mood} celebrate={Boolean(celebration)} />
            )}
          </div>
          <WeekTable key={week.monday} week={week} pending={state.pending} provisionalDates={provisionalDates} saving={saving} onChange={changeCompletion} />
          <Rewards totals={state.rewardTotals} weeklyAchievement={week.rewards.weeklyAchievement} />
        </>
      )}
    </section>
  )
}
