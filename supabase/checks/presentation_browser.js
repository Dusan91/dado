// Run as a function with DevTools evaluate_script.sourcePath on the local Vite
// /demo/daily page. Fixtures replace reads only; no protected writes or push.
async () => {
  const main = await (await fetch('/src/main.tsx')).text()
  const dependency = (name) => main.match(new RegExp(`"([^"]*/${name}\\.js\\?[^"]*)"`))[1]
  const React = (await import(dependency('react'))).default
  const clientModule = await import(dependency('react-dom_client'))
  const { createRoot } = clientModule.default ?? clientModule
  const { QueryClientProvider } = await import(dependency('@tanstack_react-query'))
  const { queryClient } = await import('/src/queryClient.ts')
  const { AppHeader } = await import('/src/AppHeader.tsx')
  const { DailyOverview } = await import('/src/daily/DailyOverview.tsx')
  const { AdminAnalytics } = await import('/src/admin/AdminAnalytics.tsx')
  const { AdminTasks, createTaskDrafts } = await import('/src/admin/AdminTasks.tsx')
  const { AdminDayStatus } = await import('/src/admin/AdminDates.tsx')
  const { createAdminRetry } = await import('/src/admin/useAdminPanel.ts')
  const { adminAuth } = await import('/src/auth/auth.ts')
  const h = React.createElement
  const results = []
  const settle = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const check = (name, passed, actual) => results.push({ name, passed: Boolean(passed), actual })
  const original = document.getElementById('root')
  original.hidden = true
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const today = '2026-12-11'
  let state, subscriber, receipt, held, headerAuthorized = false, generation = 0
  const props = { access: { step: 'authorized', householdId: 'qa-presentation', sessionId: 'qa-presentation',
    timeZone: 'Europe/Belgrade', expiresAt: Number.MAX_SAFE_INTEGER }, onAccessError() {} }
  const calls = []
  adminAuth.isCurrent = () => true
  const history = [
    { date: '2026-12-07', label: 'Stari naziv', icon: '🛏️', masked: false, scheduled: true, completed: true },
    { date: '2026-12-08', label: 'Novi naziv', icon: '📚', masked: false, scheduled: true, completed: false },
  ]
  const days = [
    { date: '2026-12-07', due: 1, done: 1, status: 'due', masked: false },
    { date: '2026-12-08', due: 3, done: 1, status: 'due', masked: false },
    { date: '2026-12-09', due: 0, done: 0, status: 'zero_due', masked: false },
    { date: '2026-12-10', due: 2, done: 0, status: 'due', masked: false },
    { date: today, due: 2, done: 2, status: 'masked', masked: true },
    { date: '2026-12-12', due: 0, done: 0, status: 'future', masked: false },
    { date: '2026-12-13', due: 0, done: 0, status: 'future', masked: true },
  ]
  adminAuth.calendarRpc = async (_session, operation, args) => {
    calls.push({ operation, args })
    if (operation === 'read_analytics') return {
      today, totals: { due: 8, done: 4 }, days, history,
      buckets: [{ firstDate: '2026-12-07', lastDate: '2026-12-13', elapsedThrough: today,
        partial: true, due: 8, done: 4 }], comparison: null,
      byTask: [{ taskId: 'dated', label: 'Novi naziv', icon: '📚', due: 4, done: 2 }],
      successfulDays: 2, currentStreak: 1, longestStreak: 2,
    }
    if (operation === 'read_tasks') return { revision: 1, today, tasks: [] }
    if (operation === 'read_admin_calendar_range') return { revision: 1, today, maskedDates: [], history: [] }
    throw Error(`Unexpected write or read: ${operation}`)
  }
  const data = {
    householdId: 'qa-presentation', queryScope: ['qa-presentation'],
    async readWeek() { return structuredClone(state) },
    subscribe(fn) { subscriber = fn; return () => {} },
    async setCompletion(request) {
      if (held) return new Promise((resolve) => { receipt = { request, resolve } })
      return { status: 'ineligible' }
    },
  }
  function dailyState(kind) {
    const done = ['confirmed', 'masked', 'stale'].includes(kind) ? 1 : 0
    const due = kind === 'empty' || kind === 'future' ? 0 : 1
    const date = kind === 'future' ? '2026-12-12' : today
    return {
      online: kind !== 'offline', pending: kind === 'pending' ? { [`task/${today}`]: true } : {},
      pendingCount: kind === 'pending' ? 1 : 0, rejected: null,
      week: { monday: '2026-12-07', today, timeZone: 'Europe/Belgrade', revision: 1,
        columns: [{ date, masked: kind === 'masked', counts: { due, done } }],
        rows: due || kind === 'future' ? [{ id: 'task', label: 'Current row', icon: '⭐',
          cells: [{ date, label: 'Dated child task — Operi zube', icon: '🪥', scheduled: true,
            masked: kind === 'masked', completed: done === 1, canEdit: !['masked', 'future'].includes(kind), token: 'v1' }] }] : [],
        counts: { due, done }, rewards: { starDates: done ? [today] : [], weeklyAchievement: false } },
      rewardTotals: { today, revision: 1, currentStreak: done, longestStreak: done, successfulDays: done,
        milestones: done ? ['first_day'] : [] },
    }
  }
  async function render(view, authorized = false) {
    headerAuthorized = authorized
    root.render(h(QueryClientProvider, { client: queryClient },
      h('div', { className: 'app-shell' },
        h(AppHeader, { authorized, busy: false, signOut() {} }),
        h('main', { className: 'app-main' }, authorized ? h('section', { className: 'auth-panel' }, view) : view))))
    await settle()
  }
  async function daily(kind) {
    state = dailyState(kind)
    await queryClient.cancelQueries({ queryKey: ['week', 'qa-presentation'] })
    queryClient.removeQueries({ queryKey: ['week', 'qa-presentation'] })
    await render(h(DailyOverview, { key: `${kind}/${++generation}`, data, date: kind === 'future' ? '2026-12-12' : null }))
    await settle()
  }
  const trigger = () => host.querySelector('.key-menu-trigger')
  async function open() { if (trigger().getAttribute('aria-expanded') !== 'true') trigger().click(); await settle() }
  async function menu() {
    await open()
    return host.querySelector('.key-menu-panel').innerText
  }
  function metrics() {
    const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
    const rect = (el) => {
      const r = el.getBoundingClientRect()
      return { text: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 65), width: r.width, height: r.height }
    }
    const targets = [...host.querySelectorAll('button,a,input,select,summary')].filter((el) => !el.disabled && visible(el))
    const short = targets.filter((el) => {
      const target = el.matches('input[type=checkbox]') ? el.closest('label') ?? el : el
      const r = target.getBoundingClientRect()
      return r.width < 47.5 || r.height < 47.5
    }).map(rect)
    const font = (selector) => {
      const el = host.querySelector(selector)
      if (!el) return null
      const s = getComputedStyle(el)
      return { size: s.fontSize, lineHeight: s.lineHeight, color: s.color, background: s.backgroundColor }
    }
    return { viewport: [innerWidth, innerHeight], authorized: headerAuthorized,
      theme: document.documentElement.dataset.theme, overflow: document.documentElement.scrollWidth > innerWidth,
      shortTargets: short, brand: font('.brand-name'), heading: font('.week-toolbar h2'),
      body: font('p'), menu: font('.nav-link'), field: font('select'), admin: font('.admin-section h2'),
      chart: host.querySelector('.recharts-line-curve')?.getAttribute('d'),
      chartWidth: host.querySelector('.analytics-chart')?.getBoundingClientRect().width,
      calendar: [...host.querySelectorAll('.analytics-calendar button,.analytics-day-picker select')].filter(visible).map(rect) }
  }
  await daily('ready')
  for (const authorized of [false, true]) {
    await render(h(DailyOverview, { key: 'ready', data, date: null }), authorized)
    const text = await menu()
    check(`header ${authorized ? 'admin' : 'signed out'}`, authorized
      ? text.includes('Administracija') && text.includes('Odjavi') && !text.includes('Moje obaveze')
      : text.includes('Prijavi') && !text.includes('Administracija'), text)
    host.querySelector('main').click()
    await settle()
    check('outside click dismisses', trigger().getAttribute('aria-expanded') === 'false')
    await open()
    const select = host.querySelector('#theme')
    select.value = 'dark'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    check('selection closes and persists dark', trigger().getAttribute('aria-expanded') === 'false'
      && localStorage.getItem('dado-theme') === 'dark' && document.documentElement.dataset.theme === 'dark')
    await open()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    check('Escape closes and restores focus', trigger().getAttribute('aria-expanded') === 'false' && document.activeElement === trigger())
  }
  for (const kind of ['ready', 'pending', 'offline', 'empty', 'future', 'masked', 'confirmed']) {
    await daily(kind)
    const mood = host.querySelector('.daily-heading .mascot-stage')?.dataset.mood
    const progress = host.querySelector('progress')?.value
    const confetti = host.querySelectorAll('.confetti').length
    check(`state ${kind} has no unsolicited confetti`, confetti === 0, { mood, progress, confetti })
    if (['ready', 'pending', 'empty', 'future'].includes(kind)) check(`${kind} no happy mascot`, mood !== 'happy')
    if (kind === 'masked') check('masked credited read-only', progress === 1 && host.querySelector('input')?.disabled)
    if (kind === 'ready') check('dated daily icon and label', host.querySelector('.daily-task-label').textContent.includes('🪥')
      && host.querySelector('.daily-task-label').textContent.includes('Dated child task'))
  }
  // Drive a real component intent, then release a matching confirmed receipt.
  await daily('ready')
  held = true
  host.querySelector('input[type=checkbox]').click()
  await settle()
  check('unconfirmed final intent has no celebration', !host.querySelector('.confetti')
    && host.querySelector('.daily-heading .mascot-stage').dataset.mood !== 'happy')
  state = dailyState('confirmed')
  state.week.revision = 2
  subscriber({ date: today, revision: 2, operationId: receipt.request.operationId })
  receipt.resolve({ status: 'committed', value: true, token: 'v2', revision: 2 })
  await settle()
  await settle()
  const combined = () => ({
    happy: host.querySelector('.daily-heading .mascot-stage')?.dataset.mood === 'happy',
    confetti: Boolean(host.querySelector('.confetti')),
    goldStar: Boolean(host.querySelector('.daily-heading .mascot path[fill="#ffdb68"]')),
    percent100: host.querySelector('progress')?.value === 1,
    message: host.querySelector('.celebration-message output')?.textContent,
  })
  check('confirmed completion combines all five signals', Object.values(combined()).every(Boolean), combined())
  const confetti = host.querySelector('.confetti')
  const motion = {
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    display: confetti && getComputedStyle(confetti).display,
    animation: confetti && getComputedStyle(confetti.firstElementChild).animationName,
    mascotAnimation: getComputedStyle(host.querySelector('.daily-heading .mascot')).animationName,
  }
  check('confirmed animation respects motion preference', motion.reduced
    ? motion.display === 'none' && motion.animation === 'none' && motion.mascotAnimation === 'none'
    : motion.display === 'block' && motion.animation === 'confetti-pop' && motion.mascotAnimation === 'mascot-hop', motion)
  state = dailyState('ready')
  state.week.revision = 3
  subscriber()
  await settle()
  check('authoritative reversal withdraws celebration', !host.querySelector('.confetti')
    && host.querySelector('.daily-heading .mascot-stage').dataset.mood !== 'happy')
  for (const kind of ['masked', 'offline', 'pending', 'empty', 'future']) {
    await daily('ready')
    host.querySelector('input[type=checkbox]').click()
    await settle()
    state = dailyState(kind)
    state.week.revision = 2
    subscriber({ date: today, revision: 2, operationId: receipt.request.operationId })
    receipt.resolve({ status: 'committed', value: true, token: 'v2', revision: 2 })
    await settle()
    await settle()
    check(`completion event cannot celebrate ${kind} snapshot`, !host.querySelector('.confetti')
      && !host.querySelector('.celebration-message output')?.textContent)
  }
  window.presentationQA = {
    results, metrics, menu, render, daily, host, calls,
    async header(authorized) { await render(null, authorized); return menu() },
    async analytics() { await render(h('div', { className: 'admin-home' }, h(AdminAnalytics, props)), true); await settle(); await settle(); },
    async tasks() { const drafts = createTaskDrafts(); drafts.retainScope('qa-presentation/qa-presentation');
      await render(h('div', { className: 'admin-home' }, h(AdminTasks, { ...props, onHistory() {}, taskDrafts: drafts, retrySlot: createAdminRetry() })), true); await settle(); await settle(); },
    async dates() { await render(h('div', { className: 'admin-home' }, h(AdminDayStatus, { ...props, retrySlot: createAdminRetry() })), true); await settle(); await settle(); },
  }
  return { results, metrics: metrics() }
}
