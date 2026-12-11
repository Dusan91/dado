import { sr } from '../copy/sr-Latn'
import type { DayCelebration, RewardTotals } from '../weekly/data'
import { Mascot } from './Mascot'

const copy = sr.rewards

export function DayStar() {
  return <span className="reward-star"><span aria-hidden="true">★</span><span className="sr-only">{sr.daily.success}</span></span>
}

export function Celebration({ event }: { event?: DayCelebration }) {
  return (
    <div className={event ? 'celebration-message' : undefined}>
      <output aria-live="polite" aria-atomic="true">{event ? copy.celebrate : ''}</output>
    </div>
  )
}

export function Rewards({ totals, weeklyAchievement = false }: { totals?: RewardTotals; weeklyAchievement?: boolean }) {
  if (!totals && !weeklyAchievement) return null
  const earned = weeklyAchievement || Boolean(totals?.milestones.length)
  return (
    <section className="rewards" aria-label={copy.title}>
      <h3>{copy.title}</h3>
      {totals && (
        <dl className="reward-totals">
          <div><dt>{copy.currentStreak}</dt><dd>{totals.currentStreak}</dd></div>
          <div><dt>{copy.longestStreak}</dt><dd>{totals.longestStreak}</dd></div>
          <div><dt>{copy.successfulDays}</dt><dd>{totals.successfulDays}</dd></div>
        </dl>
      )}
      {earned ? (
        <div className="earned-rewards">
          <Mascot mood="happy" />
          <ul aria-label={copy.achievements}>
            {weeklyAchievement && <li><span aria-hidden="true">🏆 </span>{copy.weekAward}</li>}
            {totals?.milestones.map((key) => (
              <li key={key}><span aria-hidden="true">{copy.milestones[key].icon} </span>{copy.milestones[key].title}</li>
            ))}
          </ul>
        </div>
      ) : <p>{copy.empty}</p>}
    </section>
  )
}
