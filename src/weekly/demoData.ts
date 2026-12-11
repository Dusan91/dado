import { addDays, civilDate, householdToday, householdZone, mondayOf } from './calendar'
import { cellKey, type CompletionReceipt, type CompletionRequest, type CompletionResult, type RewardTotals, type WeeklyData, type WeekSnapshot, type WeekState } from './data'
import { sr } from '../copy/sr-Latn'
import { queryClient } from '../queryClient'

const householdId = 'demo-household'
const queryScope = ['demo', householdId] as const
const fixture = [
  { id: 'bed', label: sr.weeklyDemo.bed, icon: '🛏️', weekdays: [1, 2, 3, 4, 5, 6, 0] },
  { id: 'dress', label: sr.weeklyDemo.dress, icon: '👕', weekdays: [1, 2, 3, 4, 5, 6, 0] },
  { id: 'teeth', label: sr.weeklyDemo.teeth, icon: '🪥', weekdays: [1, 2, 3, 4, 5, 6, 0] },
  { id: 'room', label: sr.weeklyDemo.room, icon: '🧹', weekdays: [1, 3, 5] },
]

interface DemoState {
  firstDate: string
  maskedDate: string
  revision: number
  cachedWeeks: string[]
  committed: Record<string, { value: boolean; token: string }>
  queued: Record<string, CompletionRequest>
  receipts?: Record<string, { request: CompletionRequest; receipt: CompletionReceipt }>
  rejected: WeekState['rejected']
}

function initialize(today: string): DemoState {
  const monday = mondayOf(today)
  return {
    firstDate: addDays(monday, -7),
    maskedDate: addDays(monday, today === addDays(monday, 6) ? 5 : 6),
    revision: 0,
    cachedWeeks: [],
    committed: {},
    queued: {},
    rejected: null,
  }
}

function getCell(state: DemoState, task: typeof fixture[number], date: string, today: string) {
  const scheduled = date >= state.firstDate && task.weekdays.includes(civilDate(date).getUTCDay())
  const masked = date === state.maskedDate
  const committed = state.committed[cellKey(task.id, date)]
  return {
    date,
    label: task.label,
    icon: task.icon,
    scheduled,
    masked,
    canEdit: scheduled && !masked && date === today,
    completed: scheduled && date <= today ? masked || (committed?.value ?? false) : null,
    token: committed?.token ?? 'initial',
  }
}

function snapshot(state: DemoState, monday: string, today: string): WeekSnapshot {
  const dates = Array.from({ length: 7 }, (_, index) => addDays(monday, index))
  const rows = fixture.map(({ id, label, icon, weekdays }) => ({
    id,
    label,
    icon,
    cells: dates.map((date) => getCell(state, { id, label, icon, weekdays }, date, today)),
  })).filter((row) => row.cells.some((cell) => cell.scheduled))

  const columns = dates.map((date, index) => {
    const eligible = rows.map((row) => row.cells[index]).filter((cell) => cell.completed !== null)
    return {
      date,
      masked: date === state.maskedDate,
      counts: { due: eligible.length, done: eligible.filter((cell) => cell.completed).length },
    }
  })
  const counts = columns.reduce((sum, { counts }) => ({
    due: sum.due + counts.due,
    done: sum.done + counts.done,
  }), { due: 0, done: 0 })

  return {
    monday,
    today,
    timeZone: householdZone,
    columns,
    rows,
    counts,
    rewards: {
      starDates: columns.filter(({ counts }) => counts.due > 0 && counts.due === counts.done).map(({ date }) => date),
      weeklyAchievement: dates[6] < today && counts.due > 0 && counts.done === counts.due,
    },
    revision: state.revision,
  }
}

function previousReceipt(state: DemoState, request: CompletionRequest) {
  const previous = state.receipts?.[`operation/${request.operationId}`]
  if (!previous) return
  const original = previous.request
  if (original.taskId !== request.taskId || original.date !== request.date ||
      original.desired !== request.desired || original.observedToken !== request.observedToken) {
    throw new Error('Completion operation ID reused with different input')
  }
  return previous.receipt
}

function rewardTotals(state: DemoState, today: string): RewardTotals {
  let currentStreak = 0
  let longestStreak = 0
  let successfulDays = 0
  let completions = 0
  for (let monday = mondayOf(state.firstDate); monday <= today; monday = addDays(monday, 7)) {
    for (const { date, counts } of snapshot(state, monday, today).columns) {
      completions += counts.done
      if (!counts.due) continue
      if (counts.done === counts.due) {
        successfulDays++
        currentStreak++
        longestStreak = Math.max(longestStreak, currentStreak)
      } else if (date < today) {
        currentStreak = 0
      }
    }
  }
  const milestones: RewardTotals['milestones'] = []
  if (successfulDays >= 1) milestones.push('first_day')
  if (successfulDays >= 3) milestones.push('three_days')
  if (longestStreak >= 7) milestones.push('streak_7')
  if (longestStreak >= 14) milestones.push('streak_14')
  if (longestStreak >= 30) milestones.push('streak_30')
  if (completions >= 100) milestones.push('tasks_100')
  return { today, revision: state.revision, currentStreak, longestStreak, successfulDays, milestones }
}

function commit(state: DemoState, key: string, request: CompletionRequest, today: string): CompletionResult {
  const previous = previousReceipt(state, request)
  if (previous) return previous
  const task = fixture.find(({ id }) => id === request.taskId)
  const cell = task && getCell(state, task, request.date, today)
  if (!cell?.canEdit) {
    state.rejected = 'ineligible'
    return { status: state.rejected }
  } else if (cell.token !== request.observedToken) {
    state.rejected = 'conflict'
    return { status: state.rejected }
  }
  state.revision += 1
  const token = String(state.revision)
  const receipt: CompletionReceipt = { status: 'committed', value: request.desired, token, revision: state.revision }
  state.committed[key] = { value: request.desired, token }
  state.receipts ??= {}
  state.receipts[`operation/${request.operationId}`] = { request, receipt }
  return receipt
}

let database: Promise<IDBDatabase> | undefined
const notices = new EventTarget()
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('dado-weekly-demo-v1')
channel?.addEventListener('message', notifyReaders)

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('dado-weekly-demo-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('state')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      database = undefined
      reject(request.error)
    }
  })
  return database
}

async function transact<T>(update: (state: DemoState | undefined, today: string) => { state?: DemoState; result: T }) {
  const db = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    // A single transaction serializes local commits and outbox changes across tabs.
    const transaction = db.transaction('state', 'readwrite')
    const store = transaction.objectStore('state')
    const read = store.get(householdId)
    let result: T
    read.onsuccess = () => {
      try {
        const next = update(read.result as DemoState | undefined, householdToday())
        result = next.result
        if (next.state) store.put(next.state, householdId)
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error)
  })
}

function notifyReaders() {
  void queryClient.cancelQueries({ queryKey: ['week', ...queryScope] })
  notices.dispatchEvent(new Event('change'))
}

function invalidate() {
  notifyReaders()
  channel?.postMessage(null)
}

export const demoWeeklyData: WeeklyData = {
  householdId,
  queryScope,
  async readWeek(requestedHousehold, anchor) {
    if (requestedHousehold !== householdId) throw new Error('Unknown demo household')
    const { result, drained } = await transact((stored, today) => {
      const online = navigator.onLine
      const monday = mondayOf(anchor)
      const state = stored ?? (online ? initialize(today) : undefined)
      const queued = Object.entries(state?.queued ?? {})
      const drained = Boolean(state && online && queued.length)
      let changed = false
      if (state && online) {
        if (drained) {
          for (const [key, request] of queued) {
            commit(state, key, request, today)
            delete state.queued[key]
          }
          changed = true
        }
        if (!state.cachedWeeks.includes(monday)) {
          state.cachedWeeks.push(monday)
          changed = true
        }
      }
      const result: WeekState = {
        week: state?.cachedWeeks.includes(monday) ? snapshot(state, monday, today) : null,
        rewardTotals: state && rewardTotals(state, today),
        online,
        pending: Object.fromEntries(Object.entries(state?.queued ?? {}).map(([key, request]) => [key, request.desired])),
        pendingCount: Object.keys(state?.queued ?? {}).length,
        rejected: state?.rejected ?? null,
      }
      return { state: changed ? state : undefined, result: { result, drained } }
    })
    if (drained) invalidate()
    return result
  },
  async setCompletion(request) {
    if (request.householdId !== householdId) throw new Error('Unknown demo household')
    const result = await transact<CompletionResult>((state, today) => {
      if (!state || !state.cachedWeeks.includes(mondayOf(request.date))) throw new Error('Week unavailable')
      const receipt = previousReceipt(state, request)
      if (receipt) return { result: receipt }
      const key = cellKey(request.taskId, request.date)
      const previous = state.queued[key]
      state.rejected = null
      // Keep the original token when replacing an offline intent.
      const next = { ...request, observedToken: previous?.observedToken ?? request.observedToken }
      if (navigator.onLine) {
        const result = commit(state, key, next, today)
        delete state.queued[key]
        return { state, result }
      }
      const task = fixture.find(({ id }) => id === request.taskId)
      const cell = task && getCell(state, task, request.date, today)
      if (!cell?.canEdit || cell.token !== next.observedToken) {
        state.rejected = cell?.canEdit ? 'conflict' : 'ineligible'
        delete state.queued[key]
        return { state, result: { status: state.rejected } }
      }
      if (cell.completed === next.desired) {
        delete state.queued[key]
        return { state, result: { status: 'cancelled' } }
      }
      state.queued[key] = next
      return { state, result: { status: 'queued' } }
    })
    invalidate()
    return result
  },
  subscribe(onInvalidate) {
    const refresh = () => onInvalidate()
    notices.addEventListener('change', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    // A continuously open tab must also notice household midnight.
    let today = householdToday()
    const timer = window.setInterval(() => {
      const next = householdToday()
      if (next === today) return
      today = next
      onInvalidate()
    }, 15_000)
    return () => {
      notices.removeEventListener('change', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.clearInterval(timer)
    }
  },
}
