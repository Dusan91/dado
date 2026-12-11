import { useState } from 'react'
import { date } from '../validation'
import { civilDate } from '../weekly/calendar'
import { NotificationPreview, type PreviewProps } from './NotificationPreview'
import {
  allDevices, conditions, formatInstant, previewTemplate, ruleCommand, templateCommand, variables, weekdays, type Change, type Config, type Overview,
  type Rule, type RuleDraft, type Template, type TemplateDraft,
} from './adminData'

type EditorProps = PreviewProps & { disabled: boolean; save: (change: Change) => void }

export function confirmNotificationDraftDiscard(container: ParentNode | null) {
  return !container?.querySelector('form[data-app-refresh-managed][data-app-refresh-blocked]')
    || window.confirm('Odbaciti nesačuvane izmene obaveštenja?')
}

const presetLabels = {
  morning: 'Jutarnji podsetnik', afternoon: 'Popodnevni podsetnik',
  evening: 'Večernji podsetnik', celebration: 'Čestitka za završene dnevne obaveze',
}

function ruleIsDirty(draft: RuleDraft, initial: RuleDraft) {
  if (draft.name !== initial.name || draft.enabled !== initial.enabled || draft.trigger !== initial.trigger
    || draft.templateId !== initial.templateId || draft.target !== initial.target) return true
  if (draft.target !== allDevices && [...draft.deviceIds].sort().join() !== [...initial.deviceIds].sort().join()) return true
  return draft.trigger === 'clock' && initial.trigger === 'clock' && (
    draft.condition !== initial.condition || draft.localTime !== initial.localTime || draft.timeZone !== initial.timeZone
    || draft.recurrence !== initial.recurrence || draft.startsOn !== initial.startsOn || draft.endsOn !== initial.endsOn
    || [...draft.weekdays].sort().join() !== [...initial.weekdays].sort().join()
  )
}

function RuleEditor({ rule, config, disabled, save, ...preview }: EditorProps & { rule?: Rule; config: Config }) {
  const [initial] = useState<RuleDraft>(() => rule ?? {
    name: '', enabled: false, trigger: 'clock', condition: 'incomplete_scheduled_tasks',
    templateId: config.templates[0]?.id ?? '', target: allDevices, deviceIds: [],
    localTime: '21:00', timeZone: preview.timeZone, recurrence: 'daily', startsOn: null, endsOn: null,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
  })
  const [draft, setDraft] = useState(initial)
  const [message, setMessage] = useState('')
  const clock = draft.trigger === 'clock' ? draft : undefined
  const once = clock?.recurrence === 'once'
  const invalidStart = Boolean(clock?.startsOn && !date.safeParse(clock.startsOn).success)
  const invalidEnd = Boolean(clock?.endsOn && !date.safeParse(clock.endsOn).success)
  const deviceOptions = [...config.devices, ...draft.deviceIds.filter((id) => !config.devices.some((device) => device.id === id))
    .map((id) => ({ id, name: `Nedostupan uređaj (${id})` }))]
  const validClock = !clock || !invalidStart && !invalidEnd && Boolean(clock.localTime && clock.timeZone.trim() &&
    (once ? clock.startsOn : clock.weekdays.length && (!clock.startsOn || !clock.endsOn || clock.startsOn <= clock.endsOn)))
  const payload: RuleDraft = {
    id: draft.id, name: draft.name.trim(), enabled: draft.enabled, templateId: draft.templateId,
    target: draft.target, deviceIds: draft.target === allDevices ? [] : draft.deviceIds,
    ...(clock ? {
      trigger: 'clock', condition: clock.condition, localTime: clock.localTime, timeZone: clock.timeZone.trim(),
      recurrence: clock.recurrence, startsOn: clock.startsOn, endsOn: once ? null : clock.endsOn,
      weekdays: once && clock.startsOn && !invalidStart ? [civilDate(clock.startsOn).getUTCDay() || 7] : clock.weekdays,
    } : { trigger: 'completion', condition: 'all_tasks_completed' }),
  }

  function switchTrigger(trigger: string) {
    if (trigger === 'completion') {
      setDraft({ ...draft, trigger, condition: 'all_tasks_completed' })
    } else {
      const original = rule?.trigger === 'clock' ? rule : undefined
      setDraft({
        ...draft, trigger: 'clock', condition: original?.condition ?? 'incomplete_scheduled_tasks',
        localTime: original?.localTime ?? '21:00', timeZone: original?.timeZone ?? preview.timeZone,
        recurrence: original?.recurrence ?? 'daily', startsOn: original?.startsOn ?? null,
        endsOn: original?.endsOn ?? null, weekdays: original?.weekdays ?? [1, 2, 3, 4, 5, 6, 7],
      })
    }
  }

  return (
    <div className="admin-fields">
      <form className="admin-editor" data-app-refresh-managed
        data-app-refresh-blocked={ruleIsDirty(draft, initial) ? '' : undefined} onSubmit={(event) => {
        event.preventDefault()
        const parsed = ruleCommand.safeParse(payload)
        if (!validClock || !parsed.success || !config.templates.some(({ id }) => id === payload.templateId)
          || payload.deviceIds.some((id) => !deviceOptions.some((device) => device.id === id))) {
          setMessage('Unesite naziv i šablon, proverite datume i dane slanja i odaberite primaoce.')
          return
        }
        setMessage('')
        save({ kind: 'saveRule', payload: parsed.data })
      }}>
        <fieldset disabled={disabled} className="admin-fields">
          <legend>{rule ? 'Izmeni pravilo slanja' : 'Novo pravilo slanja'}</legend>
          <div className="admin-fields-row">
            <label>Naziv <input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label>Šablon <select required value={draft.templateId} onChange={(event) => setDraft({ ...draft, templateId: event.target.value })}>
              <option value="" disabled>Izaberite šablon</option>
              {config.templates.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
            </select></label>
            <label>Okidač <select value={draft.trigger} disabled={Boolean(rule?.presetKey)}
              onChange={(event) => switchTrigger(event.target.value)}>
              <option value="clock">Zakazani termin</option>
              <option value="completion">Potvrđen završetak svih današnjih obaveza</option>
            </select></label>
          </div>
          {clock ? (
            <>
              <div className="admin-fields-row">
                <label>Vreme slanja <input type="time" required step={1} value={clock.localTime}
                  onChange={(event) => setDraft({ ...clock, localTime: event.target.value })} /></label>
                <label>Vremenska zona <input required value={clock.timeZone}
                  onChange={(event) => setDraft({ ...clock, timeZone: event.target.value })} /></label>
                <label>Učestalost <select value={clock.recurrence}
                  onChange={(event) => setDraft({ ...clock, recurrence: event.target.value === 'once' ? 'once' : 'daily' })}>
                  <option value="daily">Ponavljanje</option>
                  <option value="once">Jednokratno</option>
                </select></label>
              </div>
              <div className="admin-fields-row">
                <label>{once ? 'Datum slanja' : 'Datum početka'} <input type="date" max="9999-12-31" required={once || invalidStart}
                  value={invalidStart ? '' : clock.startsOn ?? ''} onChange={(event) => setDraft({ ...clock, startsOn: event.target.value || null })} /></label>
                {!once && <label>Datum završetka (uključujući i taj dan) <input type="date" max="9999-12-31" required={invalidEnd}
                  min={invalidStart ? undefined : clock.startsOn ?? undefined} value={invalidEnd ? '' : clock.endsOn ?? ''}
                  onChange={(event) => setDraft({ ...clock, endsOn: event.target.value || null })} /></label>}
              </div>
              {invalidStart && <p role="alert">Postojeći datum početka ({clock.startsOn}) nije podržan. Izaberite važeći datum.
                {!once && <button type="button" onClick={() => setDraft({ ...clock, startsOn: null })}>Ukloni datum početka</button>}
              </p>}
              {invalidEnd && <p role="alert">Postojeći datum završetka ({clock.endsOn}) nije podržan. Izaberite važeći datum.
                <button type="button" onClick={() => setDraft({ ...clock, endsOn: null })}>Ukloni datum završetka</button>
              </p>}
              {!once && <fieldset>
                <legend>Dani slanja</legend>
                <div className="admin-actions">{weekdays.map((day, index) => (
                  <label className="admin-check" key={day}>
                    <input type="checkbox" checked={clock.weekdays.includes(index + 1)}
                      onChange={(event) => setDraft({ ...clock, weekdays: event.target.checked
                        ? [...clock.weekdays, index + 1] : clock.weekdays.filter((value) => value !== index + 1) })} /> {day}
                  </label>
                ))}</div>
              </fieldset>}
              <label>Uslov za slanje <select value={clock.condition}
                onChange={(event) => setDraft({ ...clock, condition: event.target.value as keyof typeof conditions })}>
                {Object.entries(conditions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
            </>
          ) : <p>Čestitka se šalje nakon potvrđenog prelaska na sve završene današnje obaveze. Nema zakazanog termina.</p>}
          <p>Slanje se preskače na dane „Kod Oca” i kada nema planiranih obaveza.</p>
          <label>Primaoci <select value={draft.target} onChange={(event) =>
            setDraft({ ...draft, target: event.target.value === allDevices ? allDevices : 'selected_devices' })}>
            <option value={allDevices}>Svi autorizovani uređaji sa aktivnim push obaveštenjima</option>
            <option value="selected_devices">Izabrani uređaji</option>
          </select></label>
          {draft.target === 'selected_devices' && <fieldset>
            <legend>Izaberite uređaje</legend>
            {deviceOptions.length === 0 && <p>Nema dostupnih uređaja.</p>}
            {deviceOptions.map(({ id, name }) => (
              <label className="admin-check" key={id}>
                <input type="checkbox" checked={draft.deviceIds.includes(id)}
                  onChange={(event) => setDraft({ ...draft, deviceIds: event.target.checked
                    ? [...draft.deviceIds, id] : draft.deviceIds.filter((value) => value !== id) })} /> {name}
              </label>
            ))}
          </fieldset>}
          <label className="admin-check"><input type="checkbox" checked={draft.enabled}
            onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} /> Aktivno pravilo</label>
          <div className="admin-actions"><button>{rule ? 'Sačuvaj izmene' : 'Dodaj pravilo'}</button></div>
        </fieldset>
        {message && <p role="alert">{message}</p>}
      </form>
      <NotificationPreview {...preview} rule={payload.templateId && validClock ? payload : undefined} />
    </div>
  )
}

export function NotificationSchedules({ config, overview, ...props }: EditorProps & { config: Config; overview: Overview }) {
  const [editing, setEditing] = useState<string>()
  return (
    <div data-notification-editors>
      <h3>Raspored slanja</h3>
      {config.needsEveningReconciliation && <p role="alert">Postojeći večernji podsetnik nije jednoznačno prepoznat. Proverite podešavanja pre dodavanja novog pravila.</p>}
      {config.templates.length === 0 ? <p>Prvo dodajte šablon u odeljku „Šabloni”.</p> : (
        <button type="button" disabled={props.disabled} aria-expanded={editing === 'new'}
          onClick={(event) => {
            if (confirmNotificationDraftDiscard(event.currentTarget.closest('[data-notification-editors]'))) {
              setEditing(editing === 'new' ? undefined : 'new')
            }
          }}>Novo pravilo</button>
      )}
      {editing === 'new' && <RuleEditor key={config.revision} config={config} {...props} />}
      {config.rules.length === 0 && <p>Nema pravila slanja.</p>}
      <ul className="admin-list">
        {config.rules.map((rule) => (
          <li key={rule.id}>
            <h3>{rule.name}</h3>
            {rule.presetKey && <p>{presetLabels[rule.presetKey]}</p>}
            <p>{rule.enabled ? 'Aktivno' : 'Neaktivno'} · {conditions[rule.condition]}</p>
            {rule.trigger === 'clock' ? (
              <p>{rule.localTime} ({rule.timeZone}) · Sledeći termin: {formatInstant(overview.nextByRule[rule.id], rule.timeZone)}</p>
            ) : <p>Nakon potvrđenog završetka današnjih obaveza · Nema zakazanog termina.</p>}
            <div className="admin-actions">
              <button type="button" disabled={props.disabled} aria-expanded={editing === rule.id}
                onClick={(event) => {
                  if (confirmNotificationDraftDiscard(event.currentTarget.closest('[data-notification-editors]'))) {
                    setEditing(editing === rule.id ? undefined : rule.id)
                  }
                }}>Izmeni</button>
              {(!rule.presetKey || rule.presetKey === 'morning' || rule.presetKey === 'afternoon' || rule.presetKey === 'evening')
                && <button type="button" disabled={props.disabled} onClick={() => {
                  if (window.confirm(`Obrisati pravilo „${rule.name}”? Istorija slanja ostaje sačuvana.`)) {
                    props.save({ kind: 'deleteRule', payload: { id: rule.id } })
                  }
                }}>Obriši</button>}
            </div>
            {editing === rule.id && <RuleEditor key={config.revision} rule={rule} config={config} {...props} />}
          </li>
        ))}
      </ul>
    </div>
  )
}

const tokens = Object.entries(variables).map(([key, label]) => ({ token: `{{${key}}}`, label }))
function TemplateEditor({ template, disabled, save, ...preview }: EditorProps & { template?: Template }) {
  const initial = template ?? { name: '', title: '', body: '' }
  const [draft, setDraft] = useState<TemplateDraft>(initial)
  const [message, setMessage] = useState('')
  const valid = previewTemplate.safeParse(draft).success
  const dirty = draft.name !== initial.name || draft.title !== initial.title || draft.body !== initial.body
  return (
    <div className="admin-fields">
      <form className="admin-editor" data-app-refresh-managed data-app-refresh-blocked={dirty ? '' : undefined} onSubmit={(event) => {
        event.preventDefault()
        const parsed = templateCommand.safeParse(draft)
        if (!parsed.success) {
          setMessage('Unesite naziv, naslov i poruku. Koristite samo navedene promenljive.')
          return
        }
        setMessage('')
        save({ kind: 'saveTemplate', payload: parsed.data })
      }}>
        <fieldset disabled={disabled} className="admin-fields">
          <legend>{template ? 'Izmeni šablon' : 'Novi šablon'}</legend>
          {template?.legacy_literal && <p>Postojeći šablon se prikazuje doslovno dok ne sačuvate izmenu.</p>}
          <label>Naziv <input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
          <label>Naslov <input required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
          <label>Poruka <textarea className="w-full" required rows={4} value={draft.body}
            onChange={(event) => setDraft({ ...draft, body: event.target.value })} /></label>
          <div className="admin-actions"><button>{template ? 'Sačuvaj izmene' : 'Dodaj šablon'}</button></div>
        </fieldset>
        {message && <p role="alert">{message}</p>}
      </form>
      <NotificationPreview {...preview} template={valid ? draft : undefined} />
    </div>
  )
}

export function NotificationTemplates({ config, ...props }: EditorProps & { config: Config }) {
  const [editing, setEditing] = useState<string>()
  return (
    <div data-notification-editors>
      <h3>Šabloni poruka</h3>
      <p>U naslov i poruku možete uneti sledeće promenljive:</p>
      <ul className="admin-actions">{tokens.map(({ token, label }) => <li key={token}><code>{token}</code> — {label}</li>)}</ul>
      <button type="button" disabled={props.disabled} aria-expanded={editing === 'new'}
        onClick={(event) => {
          if (confirmNotificationDraftDiscard(event.currentTarget.closest('[data-notification-editors]'))) {
            setEditing(editing === 'new' ? undefined : 'new')
          }
        }}>Novi šablon</button>
      {editing === 'new' && <TemplateEditor key={config.revision} {...props} />}
      <ul className="admin-list">{config.templates.map((template) => (
        <li key={template.id}>
          <h3>{template.name}</h3>
          <p><strong>{template.title}</strong></p>
          <p>{template.body}</p>
          <button type="button" disabled={props.disabled} aria-expanded={editing === template.id}
            onClick={(event) => {
              if (confirmNotificationDraftDiscard(event.currentTarget.closest('[data-notification-editors]'))) {
                setEditing(editing === template.id ? undefined : template.id)
              }
            }}>Izmeni šablon</button>
          {editing === template.id && <TemplateEditor key={config.revision} template={template} {...props} />}
        </li>
      ))}</ul>
    </div>
  )
}
