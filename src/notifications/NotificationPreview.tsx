import { useEffect, useState } from 'react'
import { AuthError } from '../auth/auth'
import { date as civilDateSchema } from '../validation'
import { householdToday } from '../weekly/calendar'
import { formatInstant, reasonLabel, type notificationCaller, type Preview, type RuleDraft, type TemplateDraft } from './adminData'

export type PreviewProps = {
  call: ReturnType<typeof notificationCaller>
  timeZone: string
  onAccessError: () => void
}

export function NotificationPreview({ call, timeZone, onAccessError, rule, template }: PreviewProps & {
  rule?: RuleDraft
  template?: TemplateDraft
}) {
  const [date, setDate] = useState(() => householdToday(timeZone))
  const query = civilDateSchema.safeParse(date).success && (rule || template) ? JSON.stringify({
    p_date: date, p_rule: rule ?? null,
    p_template: template ? { title: template.title, body: template.body } : null,
  }) : ''
  const [result, setResult] = useState<{ query: string; call: typeof call; preview?: Preview; message?: string }>()

  useEffect(() => {
    if (!query) return
    let active = true
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const preview = await call('preview_notification_draft', JSON.parse(query), controller.signal)
        if (active) setResult({ query, call, preview })
      } catch (error) {
        if (!active) return
        if (error instanceof AuthError && ['forbidden', 'unauthenticated', 'session_changed'].includes(error.code)) {
          onAccessError()
          return
        }
        const message = error instanceof AuthError && error.code === 'configuration_unavailable'
          ? 'Profil deteta nije podešen.'
          : 'Pregled nije dostupan. Proverite datum i unete podatke.'
        setResult({ query, call, message })
      }
    }, 350)
    return () => { active = false; controller.abort(); window.clearTimeout(timer) }
  }, [call, onAccessError, query])

  const current = result?.query === query && result.call === call ? result : undefined
  return (
    <div className="admin-editor admin-fields">
      <h3>Pregled obaveštenja</h3>
      <label>Datum za prikaz <input type="date" max="9999-12-31" value={date}
        onChange={(event) => setDate(event.target.value)} /></label>
      <div aria-live="polite">
        {!query && <p>Popunite podatke za pregled.</p>}
        {query && !current && <p>Učitavanje pregleda…</p>}
        {current?.message && <p>{current.message}</p>}
        {current?.preview && (
          <>
            <p><strong>{current.preview.title}</strong></p>
            <p>{current.preview.body}</p>
            {rule && <p>{current.preview.reason ? reasonLabel(current.preview.reason) : 'Uslovi za izabrani datum su ispunjeni.'}</p>}
            {rule?.trigger === 'clock' && <p>Sledeći termin ({rule.timeZone}): {formatInstant(current.preview.nextOccurrence, rule.timeZone)}</p>}
          </>
        )}
      </div>
      <p>Pregled ne šalje obaveštenje. Primaoci se proveravaju pri slanju, a na zaključanom ekranu može se prikazati opšta poruka.</p>
    </div>
  )
}
