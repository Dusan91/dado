import { useCallback, useState, useSyncExternalStore, type FormEvent } from 'react'
import { adminAuth, AuthError } from '../auth/auth'
import { date as civilDateSchema } from '../validation'
import { householdToday } from '../weekly/calendar'
import { AdminPanelStatus } from './AdminPanelStatus'
import { calendarWrite, CalendarDate, taskFields, tasksSchema, type CalendarChange, type Task, type TaskFields } from './calendar'
import { useAdminPanel, type AdminPanelProps, type AdminRetry } from './useAdminPanel'

const weekdays = ['Ponedeljak', 'Utorak', 'Sreda', 'Četvrtak', 'Petak', 'Subota', 'Nedelja']
const icons = [
  ['⭐', 'Zvezda'], ['🛏️', 'Krevet'], ['👕', 'Majica'], ['🪥', 'Četkica za zube'],
  ['🧹', 'Metla'], ['📚', 'Knjige'], ['🎒', 'Ranac'], ['🍎', 'Jabuka'],
  ['💧', 'Voda'], ['⚽', 'Lopta'], ['🎵', 'Muzika'], ['🐾', 'Šape'],
]
const maxOrder = 2_147_483_647

type EditorFields = Omit<TaskFields, 'order'> & { order: string }
type TaskDraft = { date: string; revision: number; taskId?: string; defaults: EditorFields; fields: Partial<EditorFields> }
type DraftKind = 'create' | 'edit'

export function createTaskDrafts() {
  let scope: string | undefined
  let drafts: Partial<Record<DraftKind, TaskDraft>> = {}
  const listeners = new Set<() => void>()

  function publish(next: typeof drafts) {
    drafts = next
    listeners.forEach((listener) => listener())
  }

  return {
    get: () => drafts,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    retainScope(nextScope: string | undefined) {
      if (scope === nextScope) return
      scope = nextScope
      publish({})
    },
    set(owner: string, kind: DraftKind, draft: TaskDraft | undefined) {
      if (owner !== scope || drafts[kind] === draft) return
      publish({ ...drafts, [kind]: draft })
    },
  }
}

function TaskEditor({ task, order, disabled, draft, onDraft, onSave }: {
  task?: Task
  order: number
  disabled: boolean
  draft?: TaskDraft
  onDraft: (fields: TaskDraft['fields'] | undefined, defaults: EditorFields) => void
  onSave: (fields: TaskFields) => void
}) {
  const defaults: EditorFields = draft?.defaults ?? {
    label: task?.label ?? '', icon: task?.icon ?? icons[0][0], order: String(task?.order ?? order),
    weekdays: task?.weekdays ?? [1, 2, 3, 4, 5, 6, 7], active: task?.active ?? true,
  }
  const values = { ...defaults, ...draft?.fields }
  const choices = [...icons]
  for (const icon of [defaults.icon, values.icon]) {
    if (!choices.some(([choice]) => choice === icon)) choices.push([icon, 'Postojeća ikona'])
  }
  const [message, setMessage] = useState('')

  function change<K extends keyof EditorFields>(field: K, value: EditorFields[K]) {
    const fields = { ...draft?.fields }
    const unchanged = Array.isArray(value) ? value.join() === defaults.weekdays.join() : value === defaults[field]
    if (unchanged) delete fields[field]
    else fields[field] = value
    onDraft(Object.keys(fields).length ? fields : undefined, defaults)
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const fields = taskFields.safeParse({
      label: data.get('label'), icon: data.get('icon'), order: Number(data.get('order')),
      weekdays: data.getAll('weekday').map(Number), active: data.has('active'),
    })
    if (!fields.success) {
      setMessage(fields.error.issues.some(({ path }) => path[0] === 'label')
        ? 'Unesite naziv obaveze.' : 'Proverite unete podatke za obavezu.')
      return
    }
    setMessage('')
    onSave(fields.data)
  }

  return (
    <form className="admin-editor" data-app-refresh-managed onSubmit={save}>
      <fieldset disabled={disabled} className="admin-fields">
        <legend>{task ? 'Izmeni obavezu' : 'Nova obaveza'}</legend>
        <div className="admin-fields-row">
          <label>Naziv <input name="label" value={values.label} required
            onChange={(event) => change('label', event.currentTarget.value)} /></label>
          <label>Ikona <select name="icon" value={values.icon} onChange={(event) => change('icon', event.currentTarget.value)}>
            {choices.map(([icon, name]) => <option key={icon} value={icon}>{icon} {name}</option>)}
          </select></label>
          <label>Redosled <input name="order" type="number" min={0} max={maxOrder} step={1} value={values.order} required
            onChange={(event) => change('order', event.currentTarget.value)} /></label>
        </div>
        <fieldset>
          <legend>Dani izvršavanja</legend>
          <div className="admin-actions">
            {weekdays.map((day, index) => (
              <label key={day} className="admin-check">
                <input type="checkbox" name="weekday" value={index + 1} checked={values.weekdays.includes(index + 1)}
                  onChange={(event) => change('weekdays', event.currentTarget.checked
                    ? [...values.weekdays, index + 1].sort((a, b) => a - b)
                    : values.weekdays.filter((day) => day !== index + 1))} /> {day}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="admin-check"><input type="checkbox" name="active" checked={values.active}
          onChange={(event) => change('active', event.currentTarget.checked)} /> Aktivna</label>
        <div className="admin-actions"><button>{task ? 'Sačuvaj izmene' : 'Dodaj obavezu'}</button></div>
      </fieldset>
      {message && <p role="alert">{message}</p>}
    </form>
  )
}

function taskStatus(task: Task, date: string) {
  if (task.deletedOn && task.deletedOn <= date) return 'Obrisana'
  if (!task.applicable) return 'Ne važi na ovaj datum'
  if (task.archived) return 'Arhivirana'
  return task.active ? 'Aktivna' : 'Neaktivna'
}

export function AdminTasks({ onHistory, historyLockedTo, retrySlot, taskDrafts, ...props }: AdminPanelProps & {
  onHistory: (task: Task) => void
  historyLockedTo?: string
  retrySlot: AdminRetry
  taskDrafts: ReturnType<typeof createTaskDrafts>
}) {
  const { access } = props
  const { sessionId, householdId, timeZone } = access
  const scope = `${sessionId}/${householdId}`
  const drafts = useSyncExternalStore(taskDrafts.subscribe, taskDrafts.get)
  const heldDate = (retrySlot.getReview() ?? retrySlot.get())?.operation[1]
  const [chosenDate, setSelectedDate] = useState(drafts.edit?.date ?? drafts.create?.date
    ?? (typeof heldDate === 'string' ? heldDate : undefined))
  const selectedDate = drafts.edit?.date ?? drafts.create?.date ?? chosenDate
  const [draftDate, setDraftDate] = useState<string>()
  const [editing, setEditing] = useState(drafts.edit?.taskId)
  const load = useCallback(async (signal: AbortSignal) => {
    const read = async (effectiveDate: string) => {
      if (!civilDateSchema.safeParse(effectiveDate).success) throw new AuthError('invalid_input')
      return tasksSchema.parse(await adminAuth.calendarRpc(sessionId, 'read_tasks', {
        p_household_id: householdId, p_effective_date: effectiveDate,
      }, signal))
    }
    // Use the initial read to discover server today before exposing a default.
    const probeDate = selectedDate ?? householdToday(timeZone)
    const snapshot = await read(probeDate)
    const effectiveDate = selectedDate ?? snapshot.today
    return { ...(effectiveDate === probeDate ? snapshot : await read(effectiveDate)), effectiveDate }
  }, [sessionId, householdId, timeZone, selectedDate])
  const panel = useAdminPanel(['tasks', chosenDate], load, props, retrySlot)
  const list = panel.data
  const date = list?.effectiveDate ?? selectedDate ?? ''
  const applicable = list?.tasks.filter((task) => task.applicable) ?? []
  const readOnly = panel.disabled || !list || date < list.today
  const navigationDisabled = panel.busy || panel.retry || panel.review
  const hasDraft = Boolean(drafts.create || drafts.edit)
  const nextOrder = Math.min(maxOrder, (applicable.at(-1)?.order ?? -1) + 1)

  function updateDraft(kind: DraftKind, fields?: TaskDraft['fields'], defaults?: EditorFields, taskId?: string) {
    const previous = drafts[kind]
    taskDrafts.set(scope, kind, fields && defaults && list
      ? { date, revision: previous?.revision ?? list.revision, taskId, defaults, fields } : undefined)
  }

  function save(change: CalendarChange, kind?: DraftKind) {
    if (!list || readOnly) return
    const draft = kind && drafts[kind]
    if (draft && draft.date !== date) return
    const write = calendarWrite(access, draft ? draft.revision : list.revision, change)
    panel.submit(kind && draft ? {
      ...write,
      run: async () => {
        await write.run()
        if (taskDrafts.get()[kind] === draft) taskDrafts.set(scope, kind, undefined)
      },
    } : write)
  }

  function move(taskId: string, offset: number) {
    const ids = applicable.map(({ id }) => id)
    const index = ids.indexOf(taskId)
    const other = index + offset
    if (index < 0 || other < 0 || other >= ids.length) return
    ids[index] = ids[other]
    ids[other] = taskId
    save({ kind: 'reorder', payload: { effectiveDate: date, taskIds: ids } })
  }

  return (
    <section className="admin-section" aria-labelledby="admin-tasks-heading">
      <h2 id="admin-tasks-heading">Obaveze</h2>
      <p>Izaberite datum za prikaz rasporeda. Izmene mogu važiti od danas ili od budućeg datuma.</p>
      <form className="admin-fields-row" data-app-refresh-blocked={draftDate !== undefined && draftDate !== date ? '' : undefined} onSubmit={(event) => {
        event.preventDefault()
        if (navigationDisabled) return
        const nextDate = String(new FormData(event.currentTarget).get('date'))
        if (nextDate !== date) {
          if (hasDraft) return
          setEditing(undefined)
          setSelectedDate(nextDate)
        }
        setDraftDate(undefined)
      }}>
        <label>Datum važenja <input type="date" name="date" value={draftDate ?? date} max="9999-12-31" required
          disabled={navigationDisabled} onChange={(event) => setDraftDate(event.currentTarget.value)} /></label>
        <button disabled={navigationDisabled || (hasDraft && draftDate !== undefined && draftDate !== date)}>Prikaži raspored</button>
      </form>
      <AdminPanelStatus panel={panel} />
      {hasDraft && <p>Sačuvajte ili odbacite izmene pre promene datuma.</p>}
      {hasDraft && list && [drafts.create, drafts.edit].some((draft) => draft && draft.revision !== list.revision) &&
        <p>Raspored je izmenjen od početka uređivanja. Odbacite zastarele izmene i unesite ih ponovo prema osveženom rasporedu.</p>}
      {drafts.create && <button type="button" disabled={panel.retry} onClick={() => updateDraft('create')}>Odbaci novu obavezu</button>}
      {drafts.edit && <button type="button" disabled={panel.retry} onClick={() => updateDraft('edit')}>Odbaci izmene obaveze</button>}
      {list && (
        <>
          <h3>Raspored za <CalendarDate value={date} /></h3>
          {date >= list.today && (
            <TaskEditor key={`${date}/${list.revision}`} order={nextOrder} disabled={readOnly}
              draft={drafts.create} onDraft={(fields, defaults) => updateDraft('create', fields, defaults)}
              onSave={(fields) => save({ kind: 'create', payload: { ...fields, effectiveDate: date } }, 'create')} />
          )}
          {list.tasks.length === 0 && <p>Još nema obaveza.</p>}
          <ul className="admin-list">
            {list.tasks.map((task) => {
              const title = task.label ?? 'Obaveza bez važećeg rasporeda'
              const payload = { taskId: task.id, effectiveDate: date }
              const index = applicable.indexOf(task)
              return (
                <li key={task.id}>
                  <h3>{task.icon && <span aria-hidden="true">{task.icon} </span>}{title}</h3>
                  <p>{taskStatus(task, date)}{task.applicable && ` · Redosled: ${task.order}`}</p>
                  {task.effectiveFrom && (
                    <p>Važi od <CalendarDate value={task.effectiveFrom} />
                      {task.effectiveUntil && <> do <CalendarDate value={task.effectiveUntil} /> (bez tog datuma)</>}.
                    </p>
                  )}
                  {task.deletedOn && <p>Datum brisanja: <CalendarDate value={task.deletedOn} />.</p>}
                  {task.applicable && <p>{task.weekdays.map((day) => weekdays[day - 1]).join(', ') || 'Nema planiranih dana.'}</p>}
                  <div className="admin-actions">
                    <button type="button" disabled={historyLockedTo !== undefined && historyLockedTo !== task.id}
                      onClick={() => onHistory(task)}>Istorija izvršavanja</button>
                    {date >= list.today && task.applicable && (
                      <>
                        <button type="button" aria-expanded={editing === task.id}
                          disabled={readOnly || Boolean(drafts.edit && drafts.edit.taskId !== task.id)}
                          onClick={() => setEditing(editing === task.id ? undefined : task.id)}>Izmeni</button>
                        <button type="button" disabled={readOnly || index === 0} onClick={() => move(task.id, -1)} aria-label={`Pomeri nagore: ${title}`}>Pomeri nagore</button>
                        <button type="button" disabled={readOnly || index === applicable.length - 1} onClick={() => move(task.id, 1)} aria-label={`Pomeri nadole: ${title}`}>Pomeri nadole</button>
                        <button type="button" disabled={readOnly} onClick={() => {
                          save({ kind: task.archived ? 'restore' : 'archive', payload })
                        }}>{task.archived ? 'Vrati iz arhive' : 'Arhiviraj'}</button>
                      </>
                    )}
                    {date >= list.today && !task.deletedOn && (
                      <button type="button" disabled={readOnly} onClick={() => {
                        if (window.confirm(`Trajno obrisati „${title}” od ${date}? Istorija ostaje sačuvana.`)) {
                          save({ kind: 'delete', payload })
                        }
                      }}>Trajno obriši</button>
                    )}
                  </div>
                  {task.applicable && editing === task.id && date >= list.today && (
                    <TaskEditor key={`${date}/${list.revision}`} task={task} order={nextOrder} disabled={readOnly}
                      draft={drafts.edit} onDraft={(fields, defaults) => updateDraft('edit', fields, defaults, task.id)}
                      onSave={(fields) => {
                        const base = drafts.edit?.defaults
                        const changed: Partial<typeof fields> = {}
                        if (fields.label !== (base?.label ?? task.label)) changed.label = fields.label
                        if (fields.icon !== (base?.icon ?? task.icon)) changed.icon = fields.icon
                        if (fields.order !== Number(base?.order ?? task.order)) changed.order = fields.order
                        if (fields.active !== (base?.active ?? task.active)) changed.active = fields.active
                        if (fields.weekdays.join() !== (base?.weekdays ?? task.weekdays).join()) changed.weekdays = fields.weekdays
                        if (Object.keys(changed).length) save({ kind: 'edit', payload: { ...payload, ...changed } }, 'edit')
                        else updateDraft('edit')
                      }} />
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
