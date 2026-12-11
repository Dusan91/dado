import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { adminAuth, AuthError, type AdminAccess } from '../auth/auth'
import { beginAppChange } from '../pwa/pendingChanges'

export type AdminPanelProps = {
  access: Extract<AdminAccess, { step: 'authorized' }>
  onAccessError: () => void
  visible?: boolean
}

type AdminWrite = {
  run: () => Promise<void>
  success: string
  uncertain?: string
  configurationUnavailable?: string
  retryable?: boolean
}

type RetryEntry = { scope: string; write: AdminWrite; inFlight: boolean; operation: readonly unknown[] }
type ReviewEntry = { scope: string; message: string; operation: readonly unknown[] }

export function createAdminRetry() {
  let pending: RetryEntry | undefined
  let review: ReviewEntry | undefined
  const listeners = new Set<() => void>()
  return {
    get: () => pending,
    set: (entry: RetryEntry | undefined) => {
      if (pending === entry) return
      pending = entry
      listeners.forEach((listener) => listener())
    },
    getReview: () => review,
    setReview: (entry: ReviewEntry | undefined) => {
      if (review === entry) return
      review = entry
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export type AdminRetry = ReturnType<typeof createAdminRetry>

export function useAdminPanel<T>(operation: readonly unknown[], load: (signal: AbortSignal) => Promise<T>,
  { access, onAccessError, visible = true }: AdminPanelProps, retrySlot?: AdminRetry) {
  const client = useQueryClient()
  const [localRetry] = useState(createAdminRetry)
  const slot = retrySlot ?? localRetry
  const scope = `${access.sessionId}/${access.householdId}`
  const scopeKey = ['admin', access.sessionId, access.householdId]
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const saved = useSyncExternalStore(slot.subscribe, slot.get)
  const savedReview = useSyncExternalStore(slot.subscribe, slot.getReview)
  const retry = saved?.scope === scope ? saved : undefined
  const review = savedReview?.scope === scope ? savedReview : undefined
  const active = useRef(false)
  const pending = useRef(false)
  const authorized = !document.hidden && navigator.onLine && adminAuth.isCurrent(access.sessionId)

  const handleAccessError = useCallback((error: unknown) => {
    if (!(error instanceof AuthError) || !['unauthenticated', 'forbidden', 'session_changed'].includes(error.code)) return false
    onAccessError()
    return true
  }, [onAccessError])

  const query = useQuery({
    queryKey: [...scopeKey, ...operation],
    enabled: authorized && visible,
    queryFn: async ({ signal }) => {
      const check = () => {
        signal.throwIfAborted()
        if (!adminAuth.isCurrent(access.sessionId) || Date.now() >= access.expiresAt
          || !navigator.onLine || document.hidden) throw new AuthError('session_changed')
      }
      check()
      const result = await load(signal)
      check()
      return result
    },
  })
  const data = authorized && !query.isError ? query.data : undefined
  const fetching = authorized && query.isFetching
  const refresh = async () => {
    if (authorized && visible && !pending.current) await query.refetch()
  }

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  useEffect(() => {
    if (visible && query.error) handleAccessError(query.error)
  }, [handleAccessError, query.error, visible])

  async function execute(write: AdminWrite, previous?: RetryEntry) {
    if (!authorized || !visible || review || pending.current || slot.get() !== previous || previous?.inFlight) return
    pending.current = true
    setBusy(true)
    setMessage('')
    const entry = { scope, write, inFlight: true, operation: previous?.operation ?? operation }
    if (write.retryable) slot.set(entry)
    const endChange = beginAppChange()
    let keep = false
    try {
      await write.run()
      if (active.current) setMessage(write.success)
    } catch (error) {
      const code = error instanceof AuthError ? error.code : undefined
      const rejected = code === 'conflict' || code === 'ineligible' || code === 'invalid_input' || code === 'configuration_unavailable'
      keep = Boolean(write.retryable) && !rejected
      if (code === 'conflict' || code === 'ineligible') {
        // Replace the retry hold with a review hold before releasing the request.
        if ((write.retryable ? slot.get() === entry : active.current) && adminAuth.isCurrent(access.sessionId)) {
          slot.setReview({
            scope,
            operation: entry.operation,
            message: code === 'conflict'
              ? 'Podaci su u međuvremenu izmenjeni. Pregledajte osvežene podatke pre nove izmene.'
              : 'Ova obaveza više ne može da se ispravi. Pregledajte osvežene podatke.',
          })
        }
        return
      }
      if (!active.current || handleAccessError(error)) return
      if (code === 'invalid_input') {
        setMessage('Promena nije prihvaćena. Proverite unete podatke.')
      } else if (code === 'configuration_unavailable') {
        setMessage(write.configurationUnavailable ?? 'Promena nije prihvaćena jer potrebna podešavanja nisu dostupna.')
      } else {
        setMessage(write.uncertain ?? 'Nije potvrđeno da je promena sačuvana.')
      }
    } finally {
      try {
        await client.cancelQueries({ queryKey: scopeKey })
        await client.invalidateQueries({ queryKey: scopeKey })
      } finally {
        // Settle the shared slot even if the panel unmounted during the request.
        if (slot.get() === entry) slot.set(keep ? { ...entry, inFlight: false } : undefined)
        if (active.current) setBusy(false)
        pending.current = false
        endChange()
      }
    }
  }

  return {
    data, loadFailed: authorized && query.isError, message: review?.message ?? message,
    busy: busy || fetching || Boolean(retry?.inFlight), review: Boolean(review), retry: Boolean(retry),
    disabled: busy || fetching || !data || Boolean(review || retry),
    refresh, acknowledge: () => {
      if (review && visible && data && !busy && !fetching && !retry?.inFlight && slot.getReview() === review) {
        slot.setReview(undefined)
      }
    },
    submit: (write: AdminWrite) => {
      if (data && !review && !retry) void execute(write)
    },
    retryWrite: () => { if (retry) void execute(retry.write, retry) },
  }
}
