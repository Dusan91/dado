// Verify saved DOM/storage observations, not a replacement for executing browser scenarios.
// Run: node pwa/checks/verify-browser-evidence.mjs <pwa-admin-qa-directory>
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

assert.ok(process.argv[2], 'Provide the disposable evidence directory explicitly')
const read = (name) => JSON.parse(readFileSync(join(process.argv[2], `${name}.json`), 'utf8'))
const partition = (evidence) => evidence.storage.find((item) => item.value.outbox)?.value
let passed = 0
function check(name, condition) {
  assert.ok(condition, name)
  console.log(`PASS ${name}`)
  passed++
}
const phone = read('paired-2')
const tablet = read('paired-3')
check('existing MFA challenge does not expose protected panels',
  read('mfa-challenge-b').privatePanels === 0)
check('correct existing MFA code unlocks dashboard', read('mfa-verified-b').privatePanels === 1)
check('ended real admin session denied discovery and analytics',
  Object.values(read('ended-admin-session')).every((value) => value.result.error === 'forbidden'))
check('independent Auth principals', phone.principal !== tablet.principal)
for (const [name, client] of [['phone', phone], ['tablet', tablet]]) {
  check(`${name}: confirmed synchronized completion and award`,
    client.text.includes('33%') && client.text.includes('100%')
    && client.fields.some((field) => field.checked && !field.disabled)
    && client.text.includes('⭐ Prva zvezdica'))
}
check('offline reload retains one pending intent and confirmed progress',
  read('offline-reload').text.includes('Čeka sinhronizaciju (1)')
  && read('offline-reload').text.includes('33%') && read('offline-reload').editable === 1)
const stale = read('stale-replay')
check('stale edit rejected, authoritative value retained',
  stale.text.includes('Promena je odbijena') && stale.fields.some((field) => field.checked && !field.disabled))
const lost = read('lost-response')
check('response dropped only after a real committed write', lost.lost === 1)
check('uncertain dispatched operation durably retained',
  Object.values(partition(lost).outbox).some((queue) => queue.dispatched))
const replayed = read('lost-replayed')
check('exact replay drains queue without undoing later correction',
  Object.keys(partition(replayed).outbox).length === 0
  && replayed.fields.some((field) => !field.checked && !field.disabled)
  && partition(replayed).weeks['2026-12-07'].counts.done === 0)
check('explicit denial persists validation lock',
  read('denied').storage.some((item) => item.value.needsValidation === true))
check('denied cache hidden and uneditable after offline reload',
  !read('denied-offline').privateTask && read('denied-offline').editable === 0)
const multi = read('multitab-cancelled')
check('same-principal tab can cancel shared unsent intent',
  Object.keys(partition(multi).outbox).length === 0 && !multi.fields.some((field) => field.checked))
check('revocation test starts with a pending edit',
  Object.keys(partition(read('prerevoked-queue')).outbox).length === 1)
check('confirmed revocation purges all private records',
  read('revoked-purged').storage.length === 0 && read('revoked-purged').fields.length === 0)
const rollover = read('rollover-weekly')
check('weekly rollover projects Friday eligibility and provisional totals',
  rollover.edit.some((label) => label.includes('11. decembar'))
  && rollover.text.includes('Privremeni napredak'))
const daily = read('rollover-daily-controlled')
check('daily controlled clock is Belgrade Friday',
  daily.now === '2026-12-10T23:05:00.000Z' && daily.text.includes('Petak, 11. decembar'))
check('daily rollover includes denominator and provisional progress without awards',
  daily.text.includes('Preostalo\n1') && daily.text.includes('Privremeni napredak\n0%')
  && !daily.text.includes('Moje nagrade'))
check('dated icon and label change visible today',
  read('dated-today').text.includes('📚 QA dated reading'))
check('Monday retains dated original icon and label',
  read('dated-monday').text.includes('book Read for 15 minutes') && read('dated-monday').editable === 0)
check('historical correction propagates to locked paired view',
  read('historical-corrected').text.includes('100%') && read('historical-corrected').editable === 0)
check('inclusive mask includes both endpoints plus pre-existing Wednesday',
  read('inclusive-mask').masked.length === 3)
check('dashboard task creation succeeds', read('task-created').created === true)
check('dashboard task archive succeeds', read('task-archived').text.includes('Arhivirana'))
check('dashboard task restore succeeds', read('task-restored').text.includes('Aktivna'))
check('dashboard task reorder succeeds', read('task-reordered').firstTitle.includes('QA lifecycle task'))
check('dashboard dated deletion succeeds', read('task-deleted').text.includes('Obrisana'))
const bars = read('analytics-zero-bars').bars
check('analytics renders actual zero-width fills for zero percent',
  bars.filter((bar) => bar.empty === 'false').length === 4
  && bars.filter((bar) => bar.empty === 'false').every((bar) => bar.fill === 0))
check('analytics future no-denominator bars have no fill',
  bars.filter((bar) => bar.empty === 'true').length === 3
  && bars.filter((bar) => bar.empty === 'true').every((bar) => bar.fill === null))
for (const control of ['checkbox', 'icon', 'textarea']) {
  const result = read(`update-${control}`)
  check(`actual dirty ${control} holds waiting worker`,
    result.waiting === 'installed' && result.marker === 'before-update')
}
const update = read('update-activated')
check('reverting dirty edits activates worker and reloads',
  update.marker === null && update.waiting === null && update.active === 'activated')
for (const name of ['layout-2-390', 'layout-2-844', 'layout-weekly-settled-768', 'layout-weekly-settled-1024']) {
  const layouts = read(name)
  check(`${name}: theme selection and responsive document`,
    layouts.every((layout) => layout.theme === layout.applied && layout.documentWidth <= layout.viewport))
  check(`${name}: dark and system colors resolve consistently`,
    layouts[0].background !== layouts[1].background && layouts[1].background === layouts[2].background)
  check(`${name}: interactive targets at least 48 CSS pixels`,
    layouts.every((layout) => layout.controls.length && layout.controls.every((r) => r.width >= 48 && r.height >= 48)))
}
const offline = read('offline-restart-settled')
check('settled worker offline reload restores cached editable view',
  offline.online === false && offline.controlled && offline.editable > 0)
const reopened = read('offline-tab-reopened-settled')
check('closed app tab reopens offline with cached editable view',
  reopened.online === false && reopened.controlled && reopened.editable > 0)
console.log(JSON.stringify({ passed, unexpectedFailures: 0 }))
