import { z } from 'zod'
import { AuthError, deviceAuth, pairedIdentitySchema, type DeviceIdentity, type PairedIdentity } from '../auth/auth'
import { date } from '../validation'
import { cellKey, completionRequestSchema, replayResultSchema, rewardTotalsSchema, weekSchema } from './data'

const editSchema = z.object({ request: completionRequestSchema, baseline: z.boolean() })
export type Edit = z.infer<typeof editSchema>
export type ReplayResult = z.infer<typeof replayResultSchema>
const queueSchema = z.union([
  z.strictObject({ unsent: editSchema, dispatched: z.never().optional(), result: z.never().optional() }),
  z.strictObject({ dispatched: editSchema, unsent: editSchema.optional(), result: replayResultSchema.optional() })
    .refine(({ dispatched, result }) => result?.status !== 'committed' || result.value === dispatched.request.desired),
])

const partitionSchema = z.object({
  // Older clients could save a malformed week. Drop that snapshot without losing the outbox.
  weeks: z.record(date, z.unknown()).transform((weeks) => {
    const valid: Record<string, z.infer<typeof weekSchema>> = {}
    for (const [monday, value] of Object.entries(weeks)) {
      const week = weekSchema.safeParse(value)
      if (week.success && week.data.monday === monday) valid[monday] = week.data
    }
    return valid
  }),
  // Null records an explicit configuration_unavailable result.
  rewardTotals: rewardTotalsSchema.nullable().optional(),
  outbox: z.record(z.string(), queueSchema),
  rejected: z.enum(['conflict', 'ineligible']).nullable(),
})
type Partition = z.infer<typeof partitionSchema>

const storedBinding = pairedIdentitySchema.extend({ needsValidation: z.literal(true).optional() }).optional()
type StoredBinding = NonNullable<z.infer<typeof storedBinding>>

const activeKey = deviceAuth.storageKey
export const privateChannel = 'dado-weekly-private-v1'
export const partitionKey = (binding: PairedIdentity) =>
  JSON.stringify([activeKey, binding.householdId, binding.principalId, binding.deviceId, binding.sessionId])

// Fail closed in this tab while a denial is being saved, including if storage fails.
const locking = new Set<string>()

export function sameIdentity(binding: DeviceIdentity, identity: ReturnType<typeof deviceAuth.localIdentity>) {
  return binding.sessionId === identity?.sessionId && binding.principalId === identity.principalId
}

let database: Promise<IDBDatabase> | undefined

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('dado-weekly-private-v1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('private')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      database = undefined
      reject(request.error)
    }
  })
  return database
}

async function transact<T>(
  keys: string[],
  update: (values: unknown[], store: IDBObjectStore) => T,
  mode: IDBTransactionMode = 'readwrite',
) {
  const db = await openDatabase()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('private', mode)
    const store = transaction.objectStore('private')
    const reads = keys.map((key) => store.get(key))
    let result: T
    reads[reads.length - 1].onsuccess = () => {
      try {
        result = update(reads.map((read) => read.result as unknown), store)
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    }
    transaction.oncomplete = () => resolve(result)
    transaction.onabort = () => reject(transaction.error)
  })
}

function notifyBindingChange(change: { purged?: string; blocked?: string }) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(privateChannel)
  channel.postMessage(change)
  channel.close()
}

// Only an online validation may create a partition. Replacement and purge are atomic.
export async function resolvePrivateBinding(options: {
  validated?: PairedIdentity
  revoked?: DeviceIdentity
  denied?: DeviceIdentity
  unpairedSession?: string
  signal?: AbortSignal
}) {
  const result = await transact([activeKey], ([stored], store) => {
    options.signal?.throwIfAborted()
    const previous = storedBinding.parse(stored)
    const identity = deviceAuth.localIdentity()
    const { validated, revoked, unpairedSession } = options
    let purged: string | undefined
    if (validated && !sameIdentity(validated, identity)) throw new AuthError('session_changed')
    if (previous && (
      (identity !== undefined && !sameIdentity(previous, identity))
      || (revoked && sameIdentity(previous, revoked))
      || unpairedSession === previous.sessionId
      || (validated && partitionKey(previous) !== partitionKey(validated))
    )) {
      purged = partitionKey(previous)
      store.delete(purged)
      store.delete(activeKey)
    } else if (previous && sameIdentity(previous, identity)) {
      // Keep the queue after a denial, but require a fresh online grant to open it.
      const { needsValidation, ...binding } = previous
      const key = partitionKey(binding)
      if (options.denied && sameIdentity(previous, options.denied)) {
        store.put({ ...binding, needsValidation: true } satisfies StoredBinding, activeKey)
        return { binding: null, blocked: key }
      }
      if (validated) {
        const refreshed = { ...binding, timeZone: validated.timeZone }
        if (needsValidation || binding.timeZone !== refreshed.timeZone) store.put(refreshed, activeKey)
        return { binding: refreshed }
      }
      return { binding: needsValidation || locking.has(key) ? null : binding }
    }
    if (!validated) return { binding: null, purged }
    const binding: PairedIdentity = {
      householdId: validated.householdId, deviceId: validated.deviceId, timeZone: validated.timeZone,
      principalId: validated.principalId, sessionId: validated.sessionId,
    }
    store.put(binding, activeKey)
    store.put({ weeks: {}, outbox: {}, rejected: null } satisfies Partition, partitionKey(binding))
    return { binding, purged }
  })
  if (result.purged) locking.delete(result.purged)
  if (options.validated && result.binding) locking.delete(partitionKey(result.binding))
  if (result.purged || result.blocked) notifyBindingChange(result)
  return result.binding
}

export function privateStorage(binding: PairedIdentity, lifetime: AbortSignal) {
  const key = partitionKey(binding)
  function guard(stored: unknown, signal: AbortSignal) {
    lifetime.throwIfAborted()
    signal.throwIfAborted()
    const active = storedBinding.parse(stored)
    if (!active || partitionKey(active) !== key || active.timeZone !== binding.timeZone
      || !sameIdentity(binding, deviceAuth.localIdentity())) {
      throw new AuthError('session_changed')
    }
    if (active.needsValidation || locking.has(key)) throw new AuthError('private_locked')
  }
  function access<T>(update: (state: Partition, store: IDBObjectStore) => T, signal: AbortSignal, mode?: IDBTransactionMode) {
    return transact([activeKey, key], ([active, stored], store) => {
      guard(active, signal)
      // A late callback must never recreate a removed partition.
      if (!stored) throw new AuthError('session_changed')
      const state = partitionSchema.parse(stored)
      for (const [key, queue] of Object.entries(state.outbox)) {
        for (const edit of [queue.dispatched, queue.unsent]) {
          if (!edit) continue
          const { householdId, taskId, date } = edit.request
          if (householdId !== binding.householdId || key !== cellKey(taskId, date)) throw new AuthError('invalid_outbox')
        }
      }
      return update(state, store)
    }, mode)
  }
  return {
    key,
    check: (signal: AbortSignal) => transact([activeKey], ([active]) => guard(active, signal), 'readonly'),
    async lock() {
      locking.add(key)
      await transact([activeKey], ([stored], store) => {
        const active = storedBinding.parse(stored)
        if (active && partitionKey(active) === key) {
          store.put({ ...active, needsValidation: true } satisfies StoredBinding, activeKey)
        }
      })
      locking.delete(key)
      notifyBindingChange({ blocked: key })
    },
    read: () => access((state) => state, lifetime, 'readonly'),
    update: <T>(update: (state: Partition) => T, signal = lifetime) => access((state, store) => {
      const result = update(state)
      store.put(state, key)
      return result
    }, signal),
  }
}
