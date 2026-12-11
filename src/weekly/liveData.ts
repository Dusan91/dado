import { z } from 'zod'
import { AuthError, deviceAuth, isAccessDenied, type PairedIdentity } from '../auth/auth'
import { queryClient } from '../queryClient'
import { addDays, householdToday, mondayOf } from './calendar'
import {
  cellKey, completionRequestSchema, dayCelebrationSchema, replayResultSchema, rewardTotalsSchema, weekSchema,
  type CompletionRequest, type CompletionResult, type Counts, type DayCelebration, type RewardTotals, type WeeklyData, type WeekSnapshot,
} from './data'
import { privateChannel, privateStorage, sameIdentity, type Edit, type ReplayResult } from './privateStorage'
import { openRevisionFeed } from './revisionFeed'

type PauseMode = 'offline' | 'checking' | 'temporary'
const privateNotice = z.union([
  z.string(),
  z.object({ purged: z.string() }),
  z.object({ blocked: z.string() }),
  z.object({ key: z.string(), celebration: dayCelebrationSchema }),
])
type Network = {
  controller: AbortController
  expiresAt: number
  reads: Map<string, Promise<WeekSnapshot>>
  rewards?: Promise<RewardTotals>
  stopFeed: () => void
}

function findCell(week: WeekSnapshot | undefined, { taskId, date }: CompletionRequest) {
  return week?.rows.find(({ id }) => id === taskId)?.cells.find((cell) => cell.date === date)
}

function bindingUnavailable(error: unknown) {
  return error instanceof AuthError && ['session_changed', 'private_locked'].includes(error.code)
}

function projectCachedWeek(snapshot: WeekSnapshot, today: string, editable: boolean) {
  const countsByDate = new Map<string, Counts>()
  const rows = snapshot.rows.map((row) => ({
    ...row,
    cells: row.cells.map((cell) => {
      const eligible = cell.scheduled && cell.date <= today
      const completed = eligible ? cell.masked || cell.completed : null
      if (eligible) {
        const counts = countsByDate.get(cell.date) ?? { due: 0, done: 0 }
        counts.due++
        if (completed === true) counts.done++
        countsByDate.set(cell.date, counts)
      }
      return {
        ...cell, completed,
        canEdit: editable && eligible && !cell.masked && cell.date === today && snapshot.rewards.available !== false,
      }
    }),
  }))
  // Cached schedules can supply provisional credit, but only the snapshot can confirm rewards.
  const provisionalDates: string[] = []
  const counts = { due: 0, done: 0 }
  const columns = snapshot.columns.map((column) => {
    const day = countsByDate.get(column.date) ?? { due: 0, done: 0 }
    if (day.due !== column.counts.due || day.done !== column.counts.done) provisionalDates.push(column.date)
    counts.due += day.due
    counts.done += day.done
    return { ...column, counts: day }
  })
  return {
    week: {
      ...snapshot, today, rows, columns, counts,
      rewards: {
        ...snapshot.rewards,
        starDates: snapshot.rewards.starDates.filter((date) => date <= today),
        weeklyAchievement: snapshot.rewards.weeklyAchievement && addDays(snapshot.monday, 6) < today,
      },
    },
    provisionalDates,
  }
}

export function createLiveWeeklyData(binding: PairedIdentity, onAccessError: (closeAdapter?: boolean) => void, onReady: () => void) {
  const { sessionId, householdId, timeZone } = binding
  const lifetime = new AbortController()
  const storage = privateStorage(binding, lifetime.signal)
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(privateChannel)
  const queryScope = ['paired', storage.key] as const
  const listeners = new Set<(celebration?: DayCelebration, checkingAccess?: boolean) => void>()
  let mode: PauseMode = 'checking'
  let network: Network | undefined
  let latestRevision = -1
  let retryTimer: number | undefined
  let retryDelay = 1000
  let draining = false
  let syncFailed = false

  function invalidate(celebration?: DayCelebration) {
    if (!lifetime.signal.aborted) {
      void queryClient.cancelQueries({ queryKey: ['week', ...queryScope] })
      listeners.forEach((listener) => listener(celebration, !network && mode === 'checking'))
    }
  }

  function changed(celebration?: DayCelebration) {
    if (lifetime.signal.aborted) return
    invalidate(celebration)
    channel?.postMessage(celebration ? { key: storage.key, celebration } : storage.key)
  }

  function suspend(nextMode: PauseMode) {
    network?.controller.abort()
    network?.stopFeed()
    network = undefined
    window.clearTimeout(retryTimer)
    retryTimer = undefined
    mode = nextMode
    queryClient.removeQueries({ queryKey: ['week', ...queryScope] })
    invalidate()
  }

  function loseAccess() {
    suspend(navigator.onLine ? 'checking' : 'offline')
    onAccessError()
  }

  function hidePrivateData() {
    close()
    onAccessError(true)
  }

  function handleAccessError(error: unknown) {
    if (bindingUnavailable(error)) hidePrivateData()
    else if (isAccessDenied(error)) loseAccess()
    else return false
    return true
  }

  async function call<T>(connection: Network, name: 'read_week' | 'read_rewards' | 'set_completion_with_reward', args: object) {
    const signal = connection.controller.signal
    signal.throwIfAborted()
    if (connection.expiresAt <= Date.now()) throw new AuthError('unauthenticated')
    const result = await deviceAuth.rpc<T>(sessionId, name, { ...args, p_household_id: householdId }, signal, {
      checkBinding: () => storage.check(signal),
      async readDenied() {
        const locked = storage.lock()
        hidePrivateData()
        await locked
      },
    })
    signal.throwIfAborted()
    if (!sameIdentity(binding, deviceAuth.localIdentity())) throw new AuthError('session_changed')
    return result
  }

  function refreshRewards(connection: Network, monday: string) {
    connection.rewards ??= (async () => {
      const result = rewardTotalsSchema.parse(await call(connection, 'read_rewards', {
        p_first_date: monday, p_last_date: addDays(monday, 6),
      }))
      // Dated awards already come from read_week. Cache only the all-history totals.
      const { today, revision, currentStreak, longestStreak, successfulDays, milestones } = result
      return storage.update((state) => {
        const previous = state.rewardTotals
        if (previous && (previous.revision > revision || previous.today > today)) return previous
        return state.rewardTotals = { today, revision, currentStreak, longestStreak, successfulDays, milestones }
      }, connection.controller.signal)
    })().finally(() => { connection.rewards = undefined })
    return connection.rewards
  }

  function refreshWeek(connection: Network, monday: string) {
    const existing = connection.reads.get(monday)
    if (existing) return existing
    const signal = connection.controller.signal
    const read = (async () => {
      let week: WeekSnapshot
      do {
        const floor = latestRevision
        week = weekSchema.parse(await call(connection, 'read_week', { p_anchor: monday }))
        if (week.monday !== monday || week.timeZone !== timeZone) throw new AuthError('invalid_snapshot')
        if (week.revision < floor) throw new AuthError('stale_snapshot')
      } while (week.revision < latestRevision)
      latestRevision = week.revision
      return storage.update((state) => {
        const previous = state.weeks[monday]
        if (previous?.timeZone === timeZone && (previous.revision > week.revision || previous.today > week.today)) return previous
        state.weeks[monday] = week
        if (week.rewards.available === false) state.rewardTotals = null
        return week
      }, signal)
    })().finally(() => connection.reads.delete(monday))
    connection.reads.set(monday, read)
    return read
  }

  async function replay(connection: Network, request: CompletionRequest, monday: string): Promise<ReplayResult> {
    try {
      const receipt = replayResultSchema.parse(await call(connection, 'set_completion_with_reward', {
        p_task_id: request.taskId,
        p_date: request.date,
        p_desired: request.desired,
        p_observed_token: request.observedToken,
        p_operation_id: request.operationId,
      }))
      if (receipt.status === 'committed' && receipt.value !== request.desired) throw new AuthError('unexpected_receipt')
      return receipt
    } catch (error) {
      if (error instanceof AuthError && ['invalid_input', 'configuration_unavailable'].includes(error.code)) {
        return { status: 'ineligible' } as const
      }
      if (error instanceof AuthError && error.code === 'forbidden') {
        // A removed task can also return forbidden. Check the week under the same binding.
        const week = await refreshWeek(connection, monday)
        if (!findCell(week, request)) return { status: 'ineligible' } as const
      }
      throw error
    }
  }

  async function drain(connection: Network) {
    const signal = connection.controller.signal
    const refreshed = new Set<string>()
    while (!signal.aborted && navigator.onLine) {
      const entries = Object.entries((await storage.read()).outbox)
      if (!entries.length) return
      // On reconnect, refresh every affected week before replaying any request.
      for (const [, queue] of entries) {
        const monday = mondayOf((queue.dispatched ?? queue.unsent).request.date)
        if (refreshed.has(monday)) continue
        await refreshWeek(connection, monday)
        refreshed.add(monday)
      }

      const [key, candidate] = entries[0]
      const monday = mondayOf((candidate.dispatched ?? candidate.unsent).request.date)
      const dispatch = await storage.update((state) => {
        const queue = state.outbox[key]
        if (!queue) return
        // A dispatched request may already have committed, even if no longer eligible.
        if (queue.dispatched) return { request: queue.dispatched.request, result: queue.result }
        const { unsent } = queue
        const cell = findCell(state.weeks[monday], unsent.request)
        if (!cell?.canEdit || cell.token !== unsent.request.observedToken) {
          state.rejected = cell?.canEdit ? 'conflict' : 'ineligible'
          delete state.outbox[key]
          return
        }
        state.outbox[key] = { dispatched: unsent }
        return { request: unsent.request, result: undefined }
      }, signal)
      if (!dispatch) {
        changed()
        continue
      }

      const { request } = dispatch
      const result = dispatch.result ?? await replay(connection, request, monday)
      if (result.status === 'committed') latestRevision = Math.max(latestRevision, result.revision)
      if (!dispatch.result) {
        await storage.update((state) => {
          const queue = state.outbox[key]
          if (queue?.dispatched?.request.operationId === request.operationId) {
            // A queued receipt can be recovered after a reload; the celebration cannot.
            queue.result = result.status === 'committed'
              ? { status: result.status, value: result.value, token: result.token, revision: result.revision }
              : result
          }
          if (result.status !== 'committed') state.rejected = result.status
        }, signal)
      }
      // Keep the predecessor until the snapshot is refreshed, so edits made in
      // the meantime still serialize behind its exact receipt.
      await connection.reads.get(monday)
      await refreshWeek(connection, monday)
      await storage.update((state) => {
        const queue = state.outbox[key]
        if (queue?.dispatched?.request.operationId !== request.operationId) return
        if (result.status === 'committed') {
          if (queue.unsent && queue.unsent.request.desired !== result.value) {
            state.outbox[key] = {
              unsent: {
                baseline: result.value,
                request: { ...queue.unsent.request, observedToken: result.token },
              },
            }
            return
          }
        } else {
          state.rejected = result.status
        }
        delete state.outbox[key]
      }, signal)
      // The RPC supplies completedDay only on the transition, never on a replayed receipt.
      changed(!dispatch.result && result.status === 'committed' && result.completedDay === true
        ? { operationId: request.operationId, date: request.date, revision: result.revision }
        : undefined)
    }
  }

  function kick() {
    const connection = network
    if (!connection || !navigator.onLine || draining || retryTimer !== undefined) return
    const signal = connection.controller.signal
    draining = true
    // Serialize replay across tabs, while allowing their local edits to commit independently.
    void navigator.locks.request(storage.key, { signal }, () => drain(connection)).then(() => {
      if (signal.aborted) return
      retryDelay = 1000
      if (syncFailed) {
        syncFailed = false
        invalidate()
      }
    }).catch((error: unknown) => {
      if (signal.aborted) return
      if (handleAccessError(error)) return
      syncFailed = true
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined
        kick()
      }, retryDelay)
      retryDelay = Math.min(retryDelay * 2, 30_000)
      invalidate()
    }).finally(() => {
      draining = false
      if (network && network !== connection) kick()
      // An edit may have landed between the last empty read and release of the lock.
      else if (network && retryTimer === undefined) {
        void storage.read().then((state) => {
          if (Object.keys(state.outbox).length) kick()
        }).catch(() => {})
      }
    })
  }

  channel?.addEventListener('message', (event) => {
    const notice = privateNotice.safeParse(event.data).data
    if (notice === undefined) return
    if (typeof notice === 'object' && (('purged' in notice && notice.purged === storage.key)
      || ('blocked' in notice && notice.blocked === storage.key))) {
      hidePrivateData()
      return
    }
    if (notice === storage.key) invalidate()
    else if (typeof notice === 'object' && 'key' in notice && notice.key === storage.key) invalidate(notice.celebration)
    else return
    kick()
  })

  let provisionalToday = householdToday(timeZone)
  const midnight = window.setInterval(() => {
    const today = householdToday(timeZone)
    if (today === provisionalToday) return
    provisionalToday = today
    invalidate()
  }, 15_000)

  function close() {
    lifetime.abort()
    suspend('checking')
    window.clearInterval(midnight)
    channel?.close()
    listeners.clear()
  }

  const data: WeeklyData = {
    householdId,
    queryScope,
    async readWeek(requestedHousehold, anchor) {
      if (requestedHousehold !== householdId) throw new AuthError('forbidden')
      if (!network && mode === 'checking') return { week: null, online: false, pending: {}, pendingCount: 0, rejected: null }
      const monday = mondayOf(anchor)
      let readFailed = false
      let refreshed = false
      const connection = network
      if (connection && navigator.onLine) {
        try {
          const week = await refreshWeek(connection, monday)
          refreshed = true
          const cached = (await storage.read()).rewardTotals
          if (week.rewards.available !== false && (cached?.revision !== week.revision || cached.today !== week.today)) {
            try {
              const rewards = await refreshRewards(connection, monday)
              if (rewards.revision > week.revision || rewards.today > week.today) await refreshWeek(connection, monday)
            } catch (error) {
              if (connection.controller.signal.aborted) throw error
              if (error instanceof z.ZodError) throw error
              if (error instanceof AuthError && error.code === 'configuration_unavailable') {
                await storage.update((state) => { state.rewardTotals = null }, connection.controller.signal)
              } else {
                handleAccessError(error)
              }
            }
          }
        } catch (error) {
          if (error instanceof z.ZodError || (error instanceof AuthError && error.code === 'invalid_snapshot')) throw error
          if (!connection.controller.signal.aborted) readFailed = !handleAccessError(error)
        }
      }
      const state = await storage.read().catch((error: unknown) => {
        if (bindingUnavailable(error) && !lifetime.signal.aborted) hidePrivateData()
        throw error
      })
      lifetime.signal.throwIfAborted()
      const offline = !navigator.onLine
      const online = Boolean(network && !offline)
      const cached = state.weeks[monday]
      const snapshot = cached?.timeZone === timeZone ? cached : undefined
      const confirmed = online && connection === network && refreshed
      const today = confirmed && snapshot ? snapshot.today : householdToday(timeZone)
      let week: WeekSnapshot | null = snapshot ?? null
      let provisionalDates: readonly string[] = []
      if (snapshot && !confirmed) {
        ({ week, provisionalDates } = projectCachedWeek(snapshot, today, offline))
      }
      const pending: Record<string, boolean> = {}
      for (const [key, queue] of Object.entries(state.outbox)) {
        if (queue.result && queue.result.status !== 'committed') continue
        const edit = queue.unsent ?? queue.dispatched
        if (edit) pending[key] = edit.request.desired
      }
      const totals = state.rewardTotals
      // Older cached weeks predate the availability flag and need matching reward totals.
      const matchingTotals = totals && totals.revision === snapshot?.revision && totals.today === snapshot.today ? totals : undefined
      const awardsAvailable = totals !== null && (snapshot?.rewards.available ?? Boolean(matchingTotals))
      if (week && !awardsAvailable) {
        week = { ...week, rewards: { ...week.rewards, starDates: [], weeklyAchievement: false } }
      }
      const rewardTotals = awardsAvailable && matchingTotals?.today === week?.today ? matchingTotals : undefined
      return {
        week, today, provisionalDates, rewardTotals, online, pending, pendingCount: Object.keys(pending).length,
        rejected: state.rejected, temporaryFailure: readFailed || syncFailed || mode === 'temporary',
      }
    },
    async setCompletion(input) {
      const request = completionRequestSchema.parse(input)
      if (request.householdId !== householdId) throw new AuthError('forbidden')
      const result = await storage.update<CompletionResult>((state) => {
        const week = state.weeks[mondayOf(request.date)]
        const cell = findCell(week?.timeZone === timeZone ? week : undefined, request)
        const key = cellKey(request.taskId, request.date)
        const previous = state.outbox[key]
        if (previous?.result && previous.result.status !== 'committed') return { status: previous.result.status }
        const offline = !navigator.onLine
        const today = offline ? householdToday(timeZone) : week?.today
        if (!offline && !network) throw new AuthError('temporary_failure')
        if (!cell?.scheduled || cell.masked || request.date !== today || week?.rewards.available === false) {
          return { status: 'ineligible' }
        }
        if (cell.token !== request.observedToken) return { status: 'conflict' }
        state.rejected = null
        const baseline = previous?.unsent?.baseline ?? previous?.dispatched?.request.desired ?? cell.completed ?? false
        const next: Edit = {
          baseline,
          request: { ...request, observedToken: previous?.unsent?.request.observedToken ?? request.observedToken },
        }
        if (request.desired === baseline) {
          if (previous?.dispatched) state.outbox[key] = { dispatched: previous.dispatched, result: previous.result }
          else delete state.outbox[key]
          return { status: 'cancelled' }
        }
        state.outbox[key] = previous?.dispatched
          ? { dispatched: previous.dispatched, unsent: next, result: previous.result }
          : { unsent: next }
        return { status: 'queued' }
      })
      changed()
      kick()
      return result
    },
    subscribe(onInvalidate) {
      listeners.add(onInvalidate)
      return () => { listeners.delete(onInvalidate) }
    },
  }

  return {
    data,
    suspend,
    resume(expiresAt: number) {
      if (lifetime.signal.aborted) return
      if (network) {
        network.expiresAt = expiresAt
        invalidate()
        kick()
        return
      }
      mode = 'checking'
      network = {
        controller: new AbortController(), expiresAt, reads: new Map(),
        stopFeed: openRevisionFeed(sessionId, householdId, {
          ready() {
            onReady()
            invalidate()
          },
          notice(revision) {
            if (revision <= latestRevision) return
            latestRevision = revision
            invalidate()
          },
          gap: loseAccess,
        }),
      }
      invalidate()
      kick()
    },
    close,
  }
}
