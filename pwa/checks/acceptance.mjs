// Run: node --experimental-strip-types pwa/checks/acceptance.mjs <built-service-worker.js>
// Synthetic worker/DOM boundaries, not installation or real push delivery.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import vm from 'node:vm'
import { dailyLinkDate } from '../../src/routes.ts'
import { beginAppChange, hasPendingAppChanges } from '../../src/pwa/pendingChanges.ts'
import { addDays, householdToday, mondayOf } from '../../src/weekly/calendar.ts'

let passed = 0
function check(name, actual, expected) {
  assert.deepEqual(actual, expected, name)
  passed++
  console.log(`PASS ${name}`)
}

for (const [search, expected] of [
  ['', null],
  ['?date=2026-12-07', '2026-12-07'],
  ['?date=2024-02-29', '2024-02-29'],
  ['?date=2026-02-29', null],
  ['?date=2026-02-30', null],
  ['?date=0000-01-01', null],
  ['?date=2026-1-01', null],
  ['?date=2026-12-07&date=2026-12-08', null],
]) check(`daily parser ${search || '(legacy)'}`, dailyLinkDate(search), expected)

for (const [date, monday] of [
  ['2026-01-01', '2025-12-29'], ['2026-01-04', '2025-12-29'],
  ['2026-03-29', '2026-03-23'], ['2026-10-25', '2026-10-19'],
]) check(`Monday week for ${date}`, mondayOf(date), monday)
check('spring DST civil next day', addDays('2026-03-29', 1), '2026-03-30')
check('fall DST civil next day', addDays('2026-10-25', 1), '2026-10-26')
const ActualDate = globalThis.Date
try {
  for (const [instant, expected] of [
    ['2025-12-31T22:59:59Z', '2025-12-31'],
    ['2025-12-31T23:00:00Z', '2026-01-01'],
    ['2026-03-28T22:59:59Z', '2026-03-28'],
    ['2026-03-28T23:00:00Z', '2026-03-29'],
    ['2026-03-29T21:59:59Z', '2026-03-29'],
    ['2026-03-29T22:00:00Z', '2026-03-30'],
    ['2026-10-24T21:59:59Z', '2026-10-24'],
    ['2026-10-24T22:00:00Z', '2026-10-25'],
    ['2026-10-25T22:59:59Z', '2026-10-25'],
    ['2026-10-25T23:00:00Z', '2026-10-26'],
  ]) {
    globalThis.Date = class extends ActualDate {
      constructor(...args) { super(...(args.length ? args : [instant])) }
      static now() { return new ActualDate(instant).getTime() }
    }
    check(`controlled Belgrade date ${instant}`, householdToday('Europe/Belgrade'), expected)
  }
} finally {
  globalThis.Date = ActualDate
}

let fields = []
let blocked = false
globalThis.document = {
  querySelector: () => blocked ? {} : null,
  querySelectorAll: () => fields.map((field) => ({
    closest: () => field.managed ? {} : null, validity: { badInput: false }, ...field,
  })),
}
check('clean form permits update', hasPendingAppChanges(), false)
const finish = beginAppChange()
check('pending operation blocks update', hasPendingAppChanges(), true)
finish()
blocked = true
check('outbox marker blocks update', hasPendingAppChanges(), true)
blocked = false
fields = [{ tagName: 'INPUT', value: 'edited', defaultValue: 'original' }]
check('dirty text blocks update', hasPendingAppChanges(), true)
fields = [{ tagName: 'INPUT', type: 'checkbox', value: 'on', defaultValue: 'on', checked: true, defaultChecked: false }]
check('dirty checkbox blocks update', hasPendingAppChanges(), true)
fields[0].checked = false
check('reverted checkbox permits update', hasPendingAppChanges(), false)
const options = [
  { index: 0, selected: true, defaultSelected: false, matches: () => false },
  { index: 1, selected: false, defaultSelected: true, matches: () => false },
]
fields = [{ tagName: 'SELECT', selectedIndex: 0, size: 0, options }]
check('dirty icon select blocks update', hasPendingAppChanges(), true)
fields[0].selectedIndex = 1
check('non-first default icon permits update', hasPendingAppChanges(), false)
fields[0].selectedIndex = 0
options[1].defaultSelected = false
check('implicit first option permits update', hasPendingAppChanges(), false)
fields[0].multiple = true
check('changed multi-select blocks update', hasPendingAppChanges(), true)
fields = [{ tagName: 'TEXTAREA', value: 'edited', defaultValue: 'original' }]
check('dirty textarea blocks update', hasPendingAppChanges(), true)
fields[0].managed = true
check('controlled field uses its owner’s dirty marker', hasPendingAppChanges(), false)
blocked = true
check('controlled dirty form blocks update', hasPendingAppChanges(), true)
delete globalThis.document

const handlers = {}
const origin = 'https://acceptance.invalid'
let notifications = []
let windows = []
let actions = []
let precached = []
const sandbox = {
  URL, Map, Set, Request,
  caches: {
    has: async () => false,
    open: async () => ({ addAll: async (requests) => { precached = requests } }),
  },
  self: {
    location: { origin },
    addEventListener: (name, callback) => { handlers[name] = callback },
    registration: { showNotification: async (title, options) => { notifications.push({ title, ...options }) } },
    clients: {
      matchAll: async () => windows,
      openWindow: async (url) => { actions.push(['open', url]); return {} },
    },
  },
}
const workerFile = process.argv[2] ?? 'dist/service-worker.js'
vm.runInNewContext(readFileSync(workerFile, 'utf8'), sandbox)
async function dispatch(name, event) {
  let completion
  handlers[name]({ ...event, waitUntil: (promise) => { completion = promise } })
  await completion
}
await dispatch('install', {})
const standaloneAssets = [
  '/favicon.svg', '/icon-192.png', '/icon-512.png', '/index.html', '/manifest.webmanifest', '/mascot.svg', '/splash.svg',
  '/startup-1170x2532.png', '/startup-1536x2048.png', '/startup-2048x1536.png', '/startup-2532x1170.png',
]
const builtAsset = /^\/assets\/[^/?]+-[\w-]+\.(?:js|css|png)$/
const paths = Array.from(precached, (request) => new URL(request.url).pathname)
check('all standalone assets are precached', paths.filter((path) => !builtAsset.test(path)).sort(), standaloneAssets)
check('shell cache requests are public and match the built files', precached.every((request) => {
  const { origin: assetOrigin, pathname, search } = new URL(request.url)
  const contents = readFileSync(join(dirname(workerFile), pathname))
  return assetOrigin === origin && !search && request.method === 'GET' && request.credentials === 'omit'
    && request.integrity === `sha384-${createHash('sha384').update(contents).digest('base64')}`
}), true)
for (const request of [
  new Request(origin + '/rest/v1/rpc/read_tasks', { method: 'POST' }),
  new Request(origin + '/index.html', { headers: { Authorization: 'Bearer fixture' } }),
  new Request(origin + '/manifest.webmanifest?private=fixture'),
]) {
  let intercepted = false
  handlers.fetch({ request, respondWith: () => { intercepted = true } })
  check(`worker leaves ${request.method} ${new URL(request.url).pathname} on the network`, intercepted, false)
}
for (const [url, expected] of [
  ['/daily?date=2026-12-07', '/daily?date=2026-12-07'],
  ['/daily?date=2024-02-29', '/daily?date=2024-02-29'],
  ['/daily?date=2026-02-30', '/daily'],
  ['/daily?date=0000-01-01', '/daily'],
  ['/daily?date=2026-12-07&date=2026-12-08', '/daily'],
  ['https://malicious.invalid/daily', '/daily'],
  ['/admin', '/daily'],
  ['/daily', '/daily'],
]) {
  await dispatch('push', { data: { json: () => ({ title: 'DADO', body: 'Test', url }) } })
  check(`worker push destination ${url}`, notifications.at(-1).data.url, expected)
}
await dispatch('push', { data: { json: () => { throw new Error('invalid payload') } } })
check('unreadable push has generic visible notification', notifications.at(-1).title, 'DADO')
check('push uses the precached DADO icon', notifications.at(-1).icon, '/icon-192.png')
function client(url, name) {
  return {
    url: origin + url,
    focus: async () => { actions.push(['focus', name]); return {} },
    navigate: async (target) => {
      actions.push(['navigate', name, target])
      return { focus: async () => { actions.push(['focus', name]); return {} } }
    },
  }
}
async function click(url) {
  actions = []
  await dispatch('notificationclick', { notification: { data: { url }, close: () => {} } })
}
windows = [client('/admin', 'admin'), client('/?challenge=secret', 'pairing'), client('/daily?date=2026-12-07', 'daily')]
await click('/daily?date=2026-12-07')
check('exact daily window focused', actions, [['focus', 'daily']])
windows = [client('/admin', 'admin'), client('/?challenge=secret', 'pairing'), client('/', 'overview')]
await click('/daily?date=2026-12-07')
check('overview navigated and focused', actions, [['navigate', 'overview', origin + '/daily?date=2026-12-07'], ['focus', 'overview']])
windows = [client('/admin', 'admin'), client('/admin/reset-password#recovery', 'recovery'), client('/?challenge=secret', 'pairing')]
await click('/daily?date=2026-12-07')
check('admin recovery pairing left alone', actions, [['open', origin + '/daily?date=2026-12-07']])
await click('https://malicious.invalid')
check('click cannot leave origin', actions, [['open', origin + '/daily']])
windows = [{ url: origin + '/daily?date=2026-12-07', focus: async () => { throw new Error('window closed') } }]
await click('/daily?date=2026-12-07')
check('closed focus target opens replacement', actions, [['open', origin + '/daily?date=2026-12-07']])
console.log(JSON.stringify({ passed, unexpectedFailures: 0 }))
