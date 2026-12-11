import { sr } from '../copy/sr-Latn'
import { Mascot } from '../rewards/Mascot'
import { Celebration, Rewards } from '../rewards/Rewards'
import { civilDate, householdToday } from '../weekly/calendar'
import { cellKey, type WeeklyData } from '../weekly/data'
import { CompletionCell, Progress, WeekViewStatus } from '../weekly/WeekViewControls'
import { useWeekView } from '../weekly/useWeekView'

const fullDate = new Intl.DateTimeFormat('sr-Latn', { dateStyle: 'full', timeZone: 'UTC' })

export function DailyOverview({ data, label, date }: { data: WeeklyData; label?: string; date: string | null }) {
  const { state, celebration: event, saving, saveIssue, refresh, changeCompletion } = useWeekView(data, date)
  const week = state?.week
  const today = state?.today ?? week?.today ?? householdToday()
  const selected = date ?? today
  const provisional = state?.provisionalDates?.includes(selected)
  const copy = selected === today ? sr.daily : { ...sr.daily, ...sr.daily.dated }
  const celebration = event?.date === selected ? event : undefined
  const day = week?.columns.find(({ date }) => date === selected)
  const tasks = week?.rows.flatMap(({ id, cells }) => {
    const cell = cells.find(({ date }) => date === selected)
    return cell?.scheduled ? [{ id, cell }] : []
  }) ?? []
  const hasProgress = selected <= today && day && day.counts.due > 0
  const successful = hasProgress && week?.rewards.starDates.includes(selected)
  const mood = celebration ? 'happy' : !(state?.online ?? navigator.onLine) ? 'offline'
    : state === undefined ? 'loading' : successful ? 'happy'
    : !day || day.counts.due === 0 || day.masked ? 'empty'
    : day.counts.done > 0 ? 'encouraging' : 'ready'

  return (
    <section className="week-card daily-card" aria-labelledby="daily-date">
      <div className="daily-heading week-toolbar">
        <div>
          {label && <p className="week-demo">{label}</p>}
          <h2 id="daily-date"><time dateTime={selected} aria-current={selected === today ? 'date' : undefined}>{fullDate.format(civilDate(selected))}</time></h2>
        </div>
        <Mascot key={celebration?.operationId ?? 'daily-mascot'} mood={mood} celebrate={Boolean(celebration)} />
      </div>
      <WeekViewStatus
        state={state}
        saving={saving}
        saveIssue={saveIssue}
        refresh={refresh}
        loadingMessage={copy.refreshing}
        unavailableMessage={copy.unavailable}
      />
      <Celebration event={celebration} />
      {day && (
        <div className="daily-body">
          <div className="daily-summary">
            {day.masked && (
              <div className="daily-notice" data-masked="true">
                <strong>{sr.weekly.atFathers}</strong>
                <p>{copy.masked}</p>
              </div>
            )}
            {hasProgress && (
              <div className="week-summary">
                <h3>{sr.weekly.dailyProgress}</h3>
                <dl className="daily-counts">
                  <div><dt>{day.masked ? sr.weekly.credited : copy.completed}</dt><dd>{day.counts.done}</dd></div>
                  <div><dt>{copy.remaining}</dt><dd>{day.counts.due - day.counts.done}</dd></div>
                </dl>
                <Progress counts={day.counts} label={sr.weekly.dailyProgress} provisional={provisional} />
                {provisional ? <p>{sr.weekly.provisionalDetails}</p>
                  : Boolean(state?.pendingCount) && <p>{sr.weekly.confirmed}</p>}
                {successful ? (
                  <div className="daily-notice" data-success="true">
                    <strong><span aria-hidden="true">★ </span>{copy.success}</strong>
                    {!day.masked && !celebration && <p>{selected === today ? sr.rewards.celebrate : sr.daily.dated.congratulations}</p>}
                  </div>
                ) : !day.masked && selected === today && <p>{day.counts.done > 0 ? copy.progressEncouragement : copy.encouragement}</p>}
              </div>
            )}
          </div>
          {tasks.length > 0 ? (
            <section className="daily-tasks" aria-labelledby="daily-tasks-title">
              <h3 id="daily-tasks-title">{copy.tasks}</h3>
              <ul>
                {tasks.map(({ id, cell }) => (
                  <li key={id}>
                    <span className="daily-task-label">
                      {cell.icon && <span aria-hidden="true">{cell.icon} </span>}{cell.label}
                    </span>
                    <CompletionCell
                      cell={cell}
                      pending={state?.pending[cellKey(id, selected)]}
                      saving={saving}
                      past={selected <= today}
                      onChange={(desired) => changeCompletion(id, cell, desired)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : <p className="week-message">{copy.empty}</p>}
        </div>
      )}
      <Rewards totals={state?.rewardTotals} />
    </section>
  )
}
