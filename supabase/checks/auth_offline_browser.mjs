// Run with a separate Vite dev server: node supabase/checks/auth_offline_browser.mjs
// Uses an isolated Chrome profile; does not change the application's dependencies.
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile, unlink } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const root = process.env.OPENCODE_TEMP_DIR || '/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode'
const profile = await mkdtemp(`${root}/dado-auth-qa-`)
const origin = process.env.DADO_QA_ORIGIN || 'http://localhost:5881'
let chrome
let socket
let serial = 0
const pending = new Map()
async function start() {
  await unlink(`${profile}/DevToolsActivePort`).catch(() => {})
  chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' })
  let port
  for (let i = 0; i < 100; i++) {
    try { port = (await readFile(`${profile}/DevToolsActivePort`, 'utf8')).split('\n')[0]; break } catch { await delay(100) }
  }
  if (!port) throw new Error('Isolated Chrome failed to start')
  const target = await fetch(`http://127.0.0.1:${port}/json/new?${origin}/qa-auth-blank`, { method: 'PUT' }).then(r => r.json())
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.onmessage = ({ data }) => {
    const result = JSON.parse(data)
    if (!result.id) return
    const callback = pending.get(result.id)
    if (!callback) return
    pending.delete(result.id)
    if (result.error) callback.reject(new Error(result.error.message))
    else callback.resolve(result.result)
  }
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++serial
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + result.exceptionDetails.exception?.description)
    return result.result.value
  }
  await call('Page.enable')
  for (let i = 0; i < 100; i++) {
    if (await evaluate(`location.origin === ${JSON.stringify(origin)} && document.readyState === 'complete'`)) break
    await delay(50)
  }
  // Stop the real application before importing its data modules.
  await evaluate(`document.open(); document.write('<title>Isolated auth/offline QA</title>'); document.close()`)
  return evaluate
}
async function terminate(graceful = false) {
  const stopped = new Promise(resolve => chrome.once('exit', resolve))
  if (graceful) socket.send(JSON.stringify({ id: ++serial, method: 'Browser.close' }))
  else chrome.kill('SIGKILL')
  await stopped
  socket?.close()
}
try {
  let evaluate = await start()
  const result = await evaluate(`(${browserChecks.toString()})()`)
  for (const phase of ['denied', 'dispatch', 'receipt']) {
    // Establish the previously-paired profile on disk before crash injection.
    await terminate(phase === 'denied')
    evaluate = await start()
    const restarted = await evaluate(`(${restartChecks.toString()})(${JSON.stringify(phase)})`)
    result.passes.push(...restarted.passes)
    result.failures.push(...restarted.failures)
  }
  const evidence = { testedAt: new Date().toISOString(), origin, scope: 'real Chrome IndexedDB and Web Locks; mocked RPC/feed', ...result }
  await writeFile(process.env.DADO_QA_EVIDENCE ?? 'docs/auth-offline-browser-evidence.json', JSON.stringify(evidence, null, 2) + '\n')
  console.log(JSON.stringify(evidence, null, 2))
  process.exitCode = result.failures.length ? 1 : 0
} finally {
  socket?.close()
  chrome?.kill('SIGTERM')
}

async function browserChecks() {
  const { deviceAuth } = await import('/src/auth/auth.ts')
  const { resolvePrivateBinding, privateStorage, partitionKey } = await import('/src/weekly/privateStorage.ts')
  const { createLiveWeeklyData } = await import('/src/weekly/liveData.ts')
  const { householdToday, mondayOf, addDays } = await import('/src/weekly/calendar.ts')
  const passes = [], failures = []
  const check = (name, ok) => (ok ? passes : failures).push(name)
  const until = async (condition) => {
    for (let i = 0; i < 300; i++) {
      if (await condition()) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw new Error('Timed out waiting for test state')
  }
  let online = false
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
  const realDate = Date
  let now = realDate.parse('2026-12-11T12:00:00Z')
  class Clock extends realDate {
    constructor(...args) { super(...(args.length ? args : [now])) }
    static now() { return now }
  }
  window.Date = Clock
  // A fake feed avoids involving another principal's realtime connection.
  class Feed {
    static OPEN = 1
    readyState = 1
    listeners = {}
    constructor() { queueMicrotask(() => this.listeners.open?.()) }
    addEventListener(event, listener) { this.listeners[event] = listener }
    send() {}
    close() {}
  }
  window.WebSocket = Feed
  deviceAuth.revisionCredentials = async () => ({ socketUrl: 'ws://unused.invalid', token: 'fixture' })
  const identity = { sessionId: 'qa-session', principalId: 'qa-principal', householdId: 'qa-home', deviceId: 'qa-device', timeZone: 'Europe/Belgrade' }
  localStorage.setItem(deviceAuth.storageKey, JSON.stringify({
    id: identity.sessionId, expiresAt: now + 3600000, recovery: false,
    tokens: { access_token: 'fixture', refresh_token: 'fixture', expires_in: 3600, user: { id: identity.principalId, is_anonymous: true } },
  }))
  await resolvePrivateBinding({ validated: identity })
  const store = privateStorage(identity, new AbortController().signal)
  const date = householdToday(), monday = mondayOf(date)
  const dates = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  let token = 'base', completed = false, revision = 0
  const snapshot = () => ({
    monday, today: date, timeZone: identity.timeZone, revision,
    columns: dates.map(d => ({ date: d, masked: false, counts: { due: d <= date ? 1 : 0, done: d === date && completed ? 1 : 0 } })),
    rows: [{ id: 'qa-task', label: 'Private QA task', icon: 'book', cells: dates.map(d => ({
      date: d, label: 'Private QA task', scheduled: true, masked: false, completed: d <= date ? d === date && completed : null,
      canEdit: d === date, token: d === date ? token : 'other',
    })) }],
    counts: { due: dates.filter(d => d <= date).length, done: completed ? 1 : 0 },
    rewards: { available: true, starDates: [], weeklyAchievement: false },
  })
  await store.update(state => { state.weeks[monday] = snapshot() })
  const { weekSchema } = await import('/src/weekly/data.ts')
  const duplicate = snapshot()
  duplicate.columns[1] = duplicate.columns[0]
  const misaligned = snapshot()
  misaligned.rows[0].cells[1].date = dates[0]
  check('legacy week cells without icons remain valid', weekSchema.safeParse(snapshot()).success)
  check('duplicate week column rejected', !weekSchema.safeParse(duplicate).success)
  check('misaligned task cell rejected', !weekSchema.safeParse(misaligned).success)
  const request = (desired, operationId = crypto.randomUUID()) => ({
    householdId: identity.householdId, taskId: 'qa-task', date, desired, observedToken: token, operationId,
  })
  let accessErrors = 0
  const live = () => createLiveWeeklyData(identity, () => accessErrors++, () => {})
  let a = live()
  a.suspend('offline')
  await a.data.setCompletion(request(true, 'queued-before-denial'))
  check('offline edit persists before overlay', (await store.read()).outbox[`qa-task/${date}`].unsent.request.operationId === 'queued-before-denial')
  await store.update(state => { state.weeks[monday] = duplicate })
  const withoutCorruptWeek = await a.data.readWeek(identity.householdId, monday)
  check('cached malformed snapshot is dropped without losing the offline edit',
    !withoutCorruptWeek.week && withoutCorruptWeek.pendingCount === 1)
  await store.update(state => { state.weeks[monday] = snapshot() })
  await store.lock()
  a.close()
  check('denial blocks offline binding restore', await resolvePrivateBinding({}) === null)
  let denied = false
  try { await store.read() } catch (e) { denied = e.code === 'private_locked' }
  check('private partition unreadable after denial', denied)
  // Repeated failed validation does not grant access or delete authorized intent.
  await resolvePrivateBinding({ denied: identity })
  check('failed revalidation remains hidden', await resolvePrivateBinding({}) === null)
  await resolvePrivateBinding({ validated: identity })
  check('online regrant preserves exact queued intent', (await store.read()).outbox[`qa-task/${date}`].unsent.request.operationId === 'queued-before-denial')
  a = live()
  a.suspend('offline')
  check('offline adapter restart recovers pending overlay', (await a.data.readWeek(identity.householdId, monday)).pendingCount === 1)
  // Clear the unsent request by deliberately returning to its original baseline.
  await a.data.setCompletion(request(false))
  check('unsent inverse coalesces without dispatch', Object.keys((await store.read()).outbox).length === 0)
  const sent = []
  let release, hold = true
  deviceAuth.rpc = async (_id, name, args) => {
    if (name === 'read_week') return snapshot()
    if (name === 'read_rewards') return { revision, today: date, currentStreak: 0, longestStreak: 0, successfulDays: 0, milestones: [] }
    sent.push(structuredClone(args))
    if (hold) await new Promise(resolve => { release = resolve })
    if (args.p_observed_token !== token) return { status: 'conflict' }
    completed = args.p_desired
    token = `receipt-${++revision}`
    return { status: 'committed', value: completed, token, revision }
  }
  online = true
  a.resume(now + 3600000)
  await a.data.readWeek(identity.householdId, monday)
  const normalRpc = deviceAuth.rpc
  deviceAuth.rpc = async (...args) => args[1] === 'read_week' ? { ...misaligned, revision: 99 } : normalRpc(...args)
  let rejectedMalformed = false
  try { await a.data.readWeek(identity.householdId, monday) } catch { rejectedMalformed = true }
  check('new malformed week cannot replace confirmed snapshot',
    rejectedMalformed && (await store.read()).weeks[monday].revision === revision)
  deviceAuth.rpc = normalRpc
  const first = request(true, 'predecessor')
  await a.data.setCompletion(first)
  await until(() => sent.length === 1)
  const secondTab = window.open('about:blank', '_blank')
  if (!secondTab) throw new Error('Independent test tab could not be opened')
  secondTab.Date = Clock
  Object.defineProperty(secondTab.navigator, 'onLine', { configurable: true, get: () => online })
  const tabModule = await secondTab.eval(`import(${JSON.stringify(`${location.origin}/src/weekly/liveData.ts`)})`)
  const b = tabModule.createLiveWeeklyData(identity, () => accessErrors++, () => {})
  b.suspend('offline')
  online = false
  await b.data.setCompletion(request(false, 'dependent-tab'))
  check('second tab serializes dependent intent behind frozen dispatch', (await store.read()).outbox[`qa-task/${date}`].unsent.request.operationId === 'dependent-tab')
  online = true
  hold = false
  release()
  await until(async () => Object.keys((await store.read()).outbox).length === 0)
  check('dependent edit uses predecessor receipt token', sent.length === 2 && sent[1].p_observed_token === 'receipt-1' && sent[1].p_operation_id === 'dependent-tab')
  check('dependent inverse commits final unchecked value', completed === false)
  a.close(); b.close(); secondTab.close()
  // Simulate durable dispatched state after termination before receiving a receipt.
  const frozen = request(true, 'lost-response')
  await store.update(state => {
    state.weeks[monday] = snapshot()
    state.outbox[`qa-task/${date}`] = { dispatched: { baseline: false, request: frozen } }
  })
  let recovered = 0
  deviceAuth.rpc = async (_id, name, args) => {
    if (name === 'read_week') return snapshot()
    recovered++
    check('restart replays immutable dispatched request', args.p_operation_id === frozen.operationId && args.p_observed_token === frozen.observedToken)
    completed = true; token = 'recovered'; revision++
    return { status: 'committed', value: true, token, revision }
  }
  a = live(); a.resume(now + 3600000)
  await until(async () => Object.keys((await store.read()).outbox).length === 0)
  check('restart drains lost-response request once', recovered === 1)
  a.close()
  // Stored receipt must be finalized without a second mutation.
  await store.update(state => {
    state.outbox[`qa-task/${date}`] = {
      dispatched: { baseline: false, request: frozen },
      result: { status: 'committed', value: true, token, revision },
    }
  })
  recovered = 0
  a = live(); a.resume(now + 3600000)
  await until(async () => Object.keys((await store.read()).outbox).length === 0)
  check('restart after durable receipt does not redispatch', recovered === 0)
  a.close()
  online = false
  a = live(); a.suspend('offline')
  now = realDate.parse('2026-12-11T22:59:59Z')
  check('Belgrade date immediately before winter midnight', householdToday() === '2026-12-11')
  let midnightInvalidations = 0
  const unsubscribeMidnight = a.data.subscribe(() => { midnightInvalidations++ })
  now += 2000
  await new Promise(resolve => setTimeout(resolve, 15_100))
  check('live midnight interval invalidates open subscriber', midnightInvalidations > 0)
  unsubscribeMidnight()
  const projected = await a.data.readWeek(identity.householdId, monday)
  check('open adapter projects next Belgrade day without restart', projected.today === '2026-12-12' && !projected.week.rows[0].cells.find(c => c.date === date).canEdit)
  for (const [instant, expected] of [
    ['2026-03-29T00:59:59Z', '2026-03-29'], ['2026-03-29T01:00:00Z', '2026-03-29'],
    ['2026-03-29T21:59:59Z', '2026-03-29'], ['2026-03-29T22:00:00Z', '2026-03-30'],
    ['2026-10-25T00:59:59Z', '2026-10-25'], ['2026-10-25T01:00:00Z', '2026-10-25'],
    ['2026-10-25T22:59:59Z', '2026-10-25'], ['2026-10-25T23:00:00Z', '2026-10-26'],
  ]) {
    now = realDate.parse(instant)
    check(`Belgrade DST boundary ${instant}`, householdToday() === expected)
  }
  check('civil week crosses spring DST in seven dates', addDays('2026-03-23', 7) === '2026-03-30' && mondayOf('2026-03-29') === '2026-03-23')
  a.close()
  // Sleep advances the clock beyond the grant without advancing household today.
  now = realDate.parse('2026-12-11T12:00:00Z')
  online = false
  a = live(); a.suspend('offline')
  await store.update(state => { state.weeks[monday] = snapshot() })
  await a.data.setCompletion(request(false, 'sleep-intent'))
  let sleepWrites = 0
  deviceAuth.rpc = async (_id, name) => {
    if (name === 'read_week') return snapshot()
    if (name === 'read_rewards') return { revision, today: date, currentStreak: 0, longestStreak: 0, successfulDays: 0, milestones: [] }
    sleepWrites++
    completed = false; token = 'post-sleep'; revision++
    return { status: 'committed', value: false, token, revision }
  }
  const expiredGrant = now + 3600000
  now += 8 * 3600000
  online = true
  a.resume(expiredGrant)
  await a.data.readWeek(identity.householdId, monday)
  check('long sleep blocks replay under expired grant', sleepWrites === 0 && Object.keys((await store.read()).outbox).length === 1)
  a.suspend('checking')
  a.resume(now + 3600000)
  await until(async () => Object.keys((await store.read()).outbox).length === 0)
  check('fresh grant after long sleep resumes retained intent', sleepWrites === 1 && completed === false)
  a.close()
  online = false
  a = live()
  a.suspend('offline')
  await a.data.setCompletion(request(true, 'before-zone-correction'))
  const corrected = { ...identity, timeZone: 'UTC' }
  await resolvePrivateBinding({ validated: corrected })
  let oldZoneBlocked = false
  try { await store.read() } catch (error) { oldZoneBlocked = error.code === 'session_changed' }
  check('old-zone adapter cannot open the corrected partition', oldZoneBlocked)
  a.close()
  const correctedAdapter = createLiveWeeklyData(corrected, () => {}, () => {})
  correctedAdapter.suspend('offline')
  const correctedOffline = await correctedAdapter.data.readWeek(identity.householdId, monday)
  check('zone correction hides the old calendar and retains exact pending intent',
    !correctedOffline.week && correctedOffline.pendingCount === 1
    && (await privateStorage(corrected, new AbortController().signal).read())
      .outbox[`qa-task/${date}`].unsent.request.operationId === 'before-zone-correction')
  correctedAdapter.close()
  await resolvePrivateBinding({ revoked: identity })
  check('confirmed revocation removes offline grant', await resolvePrivateBinding({}) === null)
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open('dado-weekly-private-v1', 1)
    r.onsuccess = () => resolve(r.result); r.onerror = reject
  })
  const persisted = await new Promise(resolve => {
    const r = db.transaction('private').objectStore('private').get(partitionKey(identity))
    r.onsuccess = () => resolve(r.result)
  })
  check('confirmed revocation purges old partition and intent', persisted === undefined)
  window.Date = realDate
  await resolvePrivateBinding({ validated: identity })
  await store.update(state => {
    state.weeks[monday] = snapshot()
    state.outbox[`qa-task/${date}`] = { unsent: { baseline: false, request: { ...frozen, operationId: 'process-restart' } } }
  })
  await store.lock()
  localStorage.setItem('qa.restart', JSON.stringify({ identity, monday, date, frozenToken: frozen.observedToken }))
  return { passes, failures, accessErrors, limitations: [
    'RPC/feed mocked: not a signed-token or realtime authorization test.',
    'Independent tabs exercise data adapters, not rendered UI interactions.',
    'Clock override tests date projection, not server wall-clock midnight or sleep.',
  ] }
}

async function restartChecks(phase) {
  const { deviceAuth } = await import('/src/auth/auth.ts')
  const { resolvePrivateBinding, privateStorage } = await import('/src/weekly/privateStorage.ts')
  const { createLiveWeeklyData } = await import('/src/weekly/liveData.ts')
  const { identity, monday, date, frozenToken } = JSON.parse(localStorage.getItem('qa.restart'))
  const passes = [], failures = []
  const check = (name, ok) => (ok ? passes : failures).push(name)
  const store = privateStorage(identity, new AbortController().signal)
  const key = `qa-task/${date}`
  if (phase === 'denied') {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    check('full process restart offline keeps denied partition hidden', await resolvePrivateBinding({}) === null)
    let hidden = false
    try { await store.read() } catch (e) { hidden = e.code === 'private_locked' }
    check('full process restart cannot read denied private snapshot', hidden)
    await resolvePrivateBinding({ validated: identity })
    check('regrant after process restart retains queued operation', (await store.read()).outbox[key].unsent.request.operationId === 'process-restart')
    await store.update(state => {
      state.outbox[key] = { dispatched: state.outbox[key].unsent }
    })
    return { passes, failures }
  }
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
  check(`${phase} restart restores prior authorized partition`, Boolean(await resolvePrivateBinding({})))
  class Feed {
    static OPEN = 1
    readyState = 1
    addEventListener() {}
    send() {}
    close() {}
  }
  window.WebSocket = Feed
  deviceAuth.revisionCredentials = async () => ({ socketUrl: 'ws://unused.invalid', token: 'fixture' })
  let calls = 0
  deviceAuth.rpc = async (_id, name, args) => {
    if (name === 'read_week') return (await store.read()).weeks[monday]
    calls++
    check(`${phase} restart preserves frozen operation and token`, args.p_operation_id === 'process-restart' && args.p_observed_token === frozenToken)
    return { status: 'committed', value: true, token: 'process-receipt', revision: 100 }
  }
  const adapter = createLiveWeeklyData(identity, () => {}, () => {})
  adapter.resume(Date.now() + 3600000)
  // Return a revision high enough to represent the acknowledged request.
  await store.update(state => { state.weeks[monday].revision = 100 })
  for (let i = 0; i < 300; i++) {
    if (!Object.keys((await store.read()).outbox).length) break
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  check(`${phase} restart drains durable queue`, Object.keys((await store.read()).outbox).length === 0)
  check(`${phase} restart dispatch count`, calls === (phase === 'dispatch' ? 1 : 0))
  adapter.close()
  if (phase === 'dispatch') {
    await store.update(state => {
      state.outbox[key] = {
        dispatched: { baseline: false, request: { householdId: identity.householdId, taskId: 'qa-task', date, desired: true, observedToken: 'recovered', operationId: 'process-restart' } },
        result: { status: 'committed', value: true, token: 'process-receipt', revision: 100 },
      }
    })
  } else {
    await resolvePrivateBinding({ revoked: identity })
    localStorage.removeItem('qa.restart')
  }
  return { passes, failures }
}
