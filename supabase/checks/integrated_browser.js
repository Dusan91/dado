// Controlled mounted-component regression, not authenticated API acceptance.
// Evaluate on a fresh isolated local Vite /demo/daily document.
async () => {
  const main = await (await fetch('/src/main.tsx')).text()
  const dependency = (name) => main.match(new RegExp(`"([^"]*/${name}\\.js\\?[^"]*)"`))[1]
  const React = (await import(dependency('react'))).default
  const clientModule = await import(dependency('react-dom_client'))
  const { createRoot } = clientModule.default ?? clientModule
  const { QueryClientProvider } = await import(dependency('@tanstack_react-query'))
  const { queryClient } = await import('/src/queryClient.ts')
  const { AdminTasks, createTaskDrafts } = await import('/src/admin/AdminTasks.tsx')
  const { AdminTaskHistory } = await import('/src/admin/AdminDates.tsx')
  const { useAdminPanel, createAdminRetry } = await import('/src/admin/useAdminPanel.ts')
  const { adminAuth, AuthError } = await import('/src/auth/auth.ts')
  const { NotificationSchedules, NotificationTemplates } = await import('/src/notifications/NotificationEditors.tsx')
  const { notificationCaller, notificationWrite } = await import('/src/notifications/adminData.ts')
  const h = React.createElement
  const results = [], calls = []
  const check = (scenario, passed, actual) => {
    results.push({ scenario, passed: Boolean(passed), actual })
    if (!passed) throw Error(scenario)
  }
  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame)
  }
  document.getElementById('root').hidden = true
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const access = { step: 'authorized', householdId: 'integrated-qa', sessionId: 'integrated-qa',
    timeZone: 'Europe/Belgrade', expiresAt: Number.MAX_SAFE_INTEGER }
  const props = { access, onAccessError() {} }
  const today = '2026-12-11'
  let serverToday = today, revision = 1
  const task = { id: 'qa-task', label: 'Existing QA task', icon: '⭐', order: 0,
    weekdays: [1, 2, 3, 4, 5, 6, 7], active: true, archived: false, applicable: true,
    deletedOn: null, effectiveFrom: today, effectiveUntil: null }
  adminAuth.isCurrent = () => true
  adminAuth.calendarRpc = async (_session, operation, args) => {
    calls.push({ operation, args })
    if (operation === 'read_tasks') return { revision, today: serverToday, tasks: [task] }
    if (operation === 'mutate_calendar') throw new AuthError('conflict')
    if (operation === 'read_admin_calendar_range') return { revision: 1, today, maskedDates: [], history: [] }
    throw Error('Unexpected RPC: ' + operation)
  }
  const render = async (node) => {
    root.render(h(QueryClientProvider, { client: queryClient }, node))
    await settle()
  }
  const click = async (text) => {
    const button = [...host.querySelectorAll('button')].find(el => el.textContent.trim() === text)
    if (!button || button.disabled) throw Error('Unavailable button: ' + text)
    button.click()
    await settle()
  }
  const fill = async (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
  }
  const drafts = createTaskDrafts(), retry = createAdminRetry()
  drafts.retainScope('integrated-qa/integrated-qa')
  let generation = 0
  const tasks = () => render(h(AdminTasks, { ...props, key: ++generation,
    onHistory() {}, taskDrafts: drafts, retrySlot: retry }))
  let panel, slot = createAdminRetry()
  const load = async () => ({ revision: 1 })
  function Probe() {
    panel = useAdminPanel(['integrated-probe'], load, props, slot)
    return h('section', null, panel.message)
  }
  const ActualDate = Date
  const actualConfirm = window.confirm
  try {
    await tasks()
    await fill(host.querySelector('input[name=label]'), 'Retain new draft')
    await click('Prikaži raspored')
    check('V01 same-date submit retains new-task draft', host.querySelector('input[name=label]').value === 'Retain new draft')
    await render(null)
    check('V01 unmounted private task content concealed', !host.textContent.includes('Retain new draft'))
    await tasks()
    check('V01 same-scope remount restores new-task draft', host.querySelector('input[name=label]').value === 'Retain new draft')
    await click('Izmeni')
    await fill(host.querySelectorAll('input[name=label]')[1], 'Retain edited task')
    await click('Izmeni')
    check('V01 edit toggle retains stored edit draft', drafts.get().edit?.fields.label === 'Retain edited task')
    await click('Izmeni')
    check('V01 reopening edit restores draft', host.querySelectorAll('input[name=label]')[1].value === 'Retain edited task')
    await click('Odbaci izmene obaveze')
    check('V01 explicit edit discard clears only edit draft', !drafts.get().edit && Boolean(drafts.get().create))
    await click('Odbaci novu obavezu')
    check('V01 explicit create discard clears new draft', !drafts.get().create && host.querySelector('input[name=label]').value === '')
    await fill(host.querySelector('input[name=label]'), 'Draft before household midnight')
    serverToday = '2026-12-12'
    await queryClient.invalidateQueries({ queryKey: ['admin'] })
    await settle()
    check('V01 household midnight leaves draft attached to its now-read-only date',
      drafts.get().create?.date === today && host.querySelector('input[name=date]').value === today
      && !host.querySelector('input[name=label]'))
    await click('Odbaci novu obavezu')
    serverToday = today
    await queryClient.invalidateQueries({ queryKey: ['admin'] })
    await tasks()
    await click('Izmeni')
    await fill(host.querySelectorAll('input[name=label]')[1], 'Edit from revision 1')
    revision = 2
    task.label = 'Concurrent label'
    await render(null)
    queryClient.clear()
    await tasks()
    check('V01 refreshed editor retains original draft and precondition',
      drafts.get().edit?.revision === 1 && host.querySelectorAll('input[name=label]')[1].value === 'Edit from revision 1')
    await click('Sačuvaj izmene')
    const mutation = calls.find(({ operation }) => operation === 'mutate_calendar')
    check('V01 stale edit sends the original revision and enters conflict review',
      mutation?.args.p_expected_revision === 1 && retry.getReview() && Boolean(drafts.get().edit))
    retry.setReview(undefined)
    await settle()
    await click('Odbaci izmene obaveze')
    await fill(host.querySelector('input[name=label]'), 'Private old-scope draft')
    drafts.retainScope('replacement-session/integrated-qa')
    await settle()
    check('V01 replacement scope clears private drafts', !drafts.get().create && !host.textContent.includes('Private old-scope draft'))
    await render(h(Probe))
    panel.submit({ run: async () => { throw new AuthError('conflict') }, success: '', retryable: true })
    await settle()
    check('V01 conflict replaces exact retry with review hold', panel.review && !panel.retry && Boolean(slot.getReview()))
    await render(null)
    await render(h(Probe))
    check('V01 review survives same-scope unmount/resume', panel.review && host.textContent.includes('Podaci su u međuvremenu izmenjeni'))
    let ran = false
    panel.submit({ run: async () => { ran = true }, success: '', retryable: true })
    await settle()
    check('V01 review blocks another write before acknowledgment', !ran)
    panel.acknowledge()
    await settle()
    check('V01 acknowledgment releases review hold', !panel.review && !slot.getReview())
    let attempts = 0
    const originalWrite = { run: async () => { if (++attempts === 1) throw Error('Synthetic lost response') },
      success: 'confirmed', retryable: true }
    panel.submit(originalWrite)
    await settle()
    const originalEntry = slot.get()
    check('V01 uncertain response retains original closure', panel.retry && originalEntry.write === originalWrite)
    await render(null)
    await render(h(Probe))
    check('V01 uncertain request survives same-scope remount', panel.retry && slot.get() === originalEntry)
    panel.retryWrite()
    await settle()
    check('V01 exact closure retry settles once', attempts === 2 && !panel.retry && !slot.get())
    panel.submit({ run: async () => { throw new AuthError('configuration_unavailable') },
      success: '', retryable: true })
    await settle()
    check('V01 configuration rejection releases retry and review', !panel.retry && !panel.review && !slot.get())
    check('V01 configuration rejection is explained', host.textContent.includes('potrebna podešavanja nisu dostupna'))
    for (const offset of [-3, 3]) {
      globalThis.Date = class extends ActualDate {
        constructor(...args) { super(...(args.length ? args : [new ActualDate(today + 'T12:00:00Z').getTime() + offset * 86400000])) }
        static now() { return new ActualDate(today + 'T12:00:00Z').getTime() + offset * 86400000 }
      }
      await queryClient.cancelQueries()
      queryClient.clear()
      await render(h(AdminTaskHistory, { ...props, key: 'history' + offset, task, retrySlot: createAdminRetry() }))
      check(`V03 history default follows server Monday/today under ${offset}-day skew`,
        host.querySelector('[name=firstDate]')?.value === '2026-12-07'
        && host.querySelector('[name=lastDate]')?.value === today,
        [...host.querySelectorAll('input[type=date]')].map(el => el.value))
      await fill(host.querySelector('[name=firstDate]'), '2026-12-01')
      await fill(host.querySelector('[name=lastDate]'), '2026-12-03')
      await click('Prikaži datume')
      check(`V03 history preserves deliberate range under ${offset}-day skew`,
        host.querySelector('[name=firstDate]').value === '2026-12-01'
        && host.querySelector('[name=lastDate]').value === '2026-12-03')
    }
    globalThis.Date = ActualDate
    const rawConfig = { revision: 2, needsEveningReconciliation: false, devices: [],
      templates: [{ id: 'template', name: 'Existing template', title: 'Title', body: 'Body', legacy_literal: false }],
      rules: [{ id: 'rule', name: 'Legacy rule', trigger: 'clock', condition: 'incomplete_scheduled_tasks',
        enabled: true, templateId: 'template', presetKey: null, target: 'authorized_devices_with_active_push',
        deviceIds: [], localTime: '21:00', timeZone: access.timeZone, recurrence: 'daily',
        startsOn: '10000-01-01', endsOn: null, weekdays: [1, 2, 3, 4, 5, 6, 7] }],
    }
    let rejectTarget = true
    const notificationCall = notificationCaller(access.sessionId, access.householdId, async (_id, name, args) => {
      if (name === 'read_notification_config') return rawConfig
      if (name === 'preview_notification_draft') return { title: 'Title', body: 'Body', reason: null, nextOccurrence: null }
      calls.push({ operation: name, args })
      if (rejectTarget) throw new AuthError('device_unauthorized')
      return { id: args.p_payload.id, revision: 3 }
    })
    const config = await notificationCall('read_notification_config')
    let change
    const editorProps = { config, overview: { nextByRule: {} }, timeZone: access.timeZone, disabled: false,
      call: notificationCall, onAccessError() {}, save: (value) => { change = value } }
    await render(h(NotificationSchedules, editorProps))
    await click('Izmeni')
    check('V04 legacy out-of-range rule remains editable and explains its unsupported date',
      host.textContent.includes('10000-01-01') && host.querySelector('.admin-editor input[type=date]').value === '')
    await click('Ukloni datum početka')
    window.confirm = () => false
    await click('Novo pravilo')
    check('V04 declining a rule switch keeps the dirty rule open', host.textContent.includes('Izmeni pravilo slanja'))
    await click('Sačuvaj izmene')
    check('V04 explicit date removal yields a valid repair command', change?.kind === 'saveRule' && change.payload.startsOn === null)
    window.confirm = () => true
    await click('Novo pravilo')
    check('V04 confirming rule discard opens the requested editor', host.textContent.includes('Novo pravilo slanja'))
    await render(h(NotificationTemplates, editorProps))
    await click('Izmeni šablon')
    await fill(host.querySelector('.admin-editor input'), 'Dirty template')
    window.confirm = () => false
    await click('Izmeni šablon')
    check('V04 declining template close retains the draft', host.querySelector('.admin-editor input')?.value === 'Dirty template')
    window.confirm = () => true
    await click('Novi šablon')
    check('V04 confirming template discard opens the new editor', host.querySelector('.admin-editor input')?.value === '')
    await render(h(Probe))
    panel.submit(notificationWrite(notificationCall, 2, { kind: 'disableDevicePush', payload: { id: 'inactive' } }))
    await settle()
    check('V04 target rejection releases the notification retry hold and is explained',
      !panel.retry && !panel.review && host.textContent.includes('Uređaj više nema autorizovan pristup'))
    rejectTarget = false
    panel.submit(notificationWrite(notificationCall, 2, { kind: 'disableDevicePush', payload: { id: 'alternate' } }))
    await settle()
    check('V04 a valid alternative remains writable after target rejection', host.textContent.includes('Promena je sačuvana.'))
  } catch (error) {
    results.push({ scenario: 'harness execution', passed: false, error: String(error), text: host.innerText })
  } finally {
    globalThis.Date = ActualDate
    window.confirm = actualConfirm
    root.unmount()
    host.remove()
    document.getElementById('root').hidden = false
  }
  return { scope: 'Mounted current-source components with controlled adapters; no real Auth, receipts or waiting worker',
    target: location.origin, results, calls, completedAt: new ActualDate().toISOString() }
}
