import { useEffect, useRef, useState } from 'react'
import { AuthError, deviceAuth, type PairedIdentity } from '../auth/auth'
import { sr } from '../copy/sr-Latn'
import { beginAppChange } from './pendingChanges'

type PushState = { enabled: boolean; permission: NotificationPermission | 'unknown'; subscribed: boolean }

const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim() ?? ''
const keyBytes = /^[A-Za-z0-9_-]{87}$/.test(publicKey)
  ? Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '='), (character) => character.charCodeAt(0))
  : null
const applicationServerKey = keyBytes?.[0] === 4 ? keyBytes.buffer : undefined

const copy = sr.push
type PushStatus = 'preparing' | 'denied' | 'worker' | 'ready' | 'off' | 'failed' | 'renew'

function pushAvailability() {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = matchMedia('(display-mode: standalone)').matches
    || ('standalone' in navigator && navigator.standalone === true)
  if (window.isSecureContext && ios && !standalone) return 'install'
  if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator)
    || !('Notification' in window) || !('PushManager' in window)) return 'unsupported'
  return applicationServerKey ? null : 'unconfigured'
}

function isCurrentSubscription(subscription: PushSubscription) {
  const key = new Uint8Array(subscription.options.applicationServerKey ?? new ArrayBuffer(0))
  return (subscription.expirationTime === null || subscription.expirationTime > Date.now())
    && key.length === keyBytes?.length && key.every((value, index) => value === keyBytes[index])
}

export function DevicePush({ binding }: { binding: PairedIdentity }) {
  const { householdId, sessionId } = binding
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | undefined>()
  const [remote, setRemote] = useState<PushState>()
  const [status, setStatus] = useState<PushStatus>('preparing')
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const confirmed = useRef<string | null>(null)
  const availability = pushAvailability()
  const lock = `${deviceAuth.storageKey}.push`

  useEffect(() => {
    const lifetime = new AbortController()
    const { signal } = lifetime
    const workers = availability === null ? navigator.serviceWorker : undefined

    async function sync() {
      if (working.current || document.visibilityState !== 'visible') return
      try {
        await navigator.locks.request(lock, { signal }, async () => {
          if (working.current) return
          const reg = await workers?.getRegistration('/')
          const active = reg?.active ? reg : undefined
          signal.throwIfAborted()
          setRegistration(active)
          let state = await deviceAuth.rpc<PushState>(sessionId, 'read_push_state', { p_household_id: householdId }, signal)
          setRemote(state)
          if (!workers) return

          const permission = Notification.permission
          if (permission !== 'granted' && state.permission !== permission) {
            state = await deviceAuth.rpc<PushState>(sessionId, 'report_push_permission', {
              p_household_id: householdId, p_permission: permission,
            }, signal)
            setRemote(state)
          }
          if (permission === 'denied') return setStatus('denied')
          if (!active) return setStatus('worker')
          if (!state.enabled || permission !== 'granted' || state.permission !== 'granted') {
            confirmed.current = null
            return setStatus('off')
          }

          let subscription = await active.pushManager.getSubscription()
          const replacedByBrowser = subscription && confirmed.current !== null
            && JSON.stringify(subscription.toJSON()) !== confirmed.current
          const replace = subscription && (!isCurrentSubscription(subscription) || (!state.subscribed && !replacedByBrowser))
          if (!subscription || !state.subscribed || replace) setStatus('renew')
          if (subscription && replace) {
            signal.throwIfAborted()
            await subscription.unsubscribe()
            subscription = null
          }
          signal.throwIfAborted()
          subscription ??= await active.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
          const payload = subscription.toJSON()
          const serialized = JSON.stringify(payload)
          if (!state.subscribed || confirmed.current !== serialized) {
            state = await deviceAuth.rpc<PushState>(sessionId, 'register_push', {
              p_household_id: householdId, p_subscription: payload,
            }, signal)
            setRemote(state)
          }
          confirmed.current = serialized
          setStatus(state.enabled && state.subscribed ? 'ready' : 'off')
        })
      } catch {
        if (!signal.aborted) setStatus((current) => current === 'renew' ? current : 'failed')
      }
    }

    function onMessage(event: MessageEvent) {
      if (event.data === 'dado:push-subscription-changed') void sync()
    }
    queueMicrotask(() => { if (!signal.aborted) void sync() })
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    window.addEventListener('pageshow', sync)
    workers?.addEventListener('controllerchange', sync)
    workers?.addEventListener('message', onMessage)
    return () => {
      lifetime.abort()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('pageshow', sync)
      workers?.removeEventListener('controllerchange', sync)
      workers?.removeEventListener('message', onMessage)
    }
  }, [availability, householdId, lock, sessionId])

  async function change(enabled: boolean) {
    if (working.current || (enabled && !registration)) return
    working.current = true
    setBusy(true)
    const endChange = beginAppChange()
    try {
      // Start the permission request directly in the click, before locks or network work.
      const permission = enabled && Notification.permission === 'default'
        ? await Notification.requestPermission() : typeof Notification === 'undefined' ? null : Notification.permission
      const signal = AbortSignal.timeout(30_000)
      await navigator.locks.request(lock, { signal }, async () => {
        const setEnabled = (value: boolean, actualPermission = permission) => deviceAuth.rpc<PushState>(
          sessionId, 'set_push_preference',
          { p_household_id: householdId, p_enabled: value, p_permission: actualPermission }, signal,
        )
        if (!enabled || permission !== 'granted' || !registration) {
          const state = await setEnabled(false)
          setRemote(state)
          confirmed.current = null
          setStatus(permission === 'denied' ? 'denied' : 'off')
          if (registration) {
            const subscription = await registration.pushManager.getSubscription().catch(() => null)
            await subscription?.unsubscribe().catch(() => false)
          }
          return
        }

        // Validate the paired session before making a browser subscription change.
        const state = await deviceAuth.rpc<PushState>(sessionId, 'read_push_state', { p_household_id: householdId }, signal)
        const manager = registration.pushManager
        const subscribe = () => manager.subscribe({ userVisibleOnly: true, applicationServerKey })
        let subscription = await manager.getSubscription()
        if (subscription && (!isCurrentSubscription(subscription)
          || (state.permission === 'granted' && state.enabled && !state.subscribed))) {
          await subscription.unsubscribe()
          subscription = null
        }
        subscription ??= await subscribe()
        const register = (value: PushSubscription) => deviceAuth.rpc<PushState>(sessionId, 'register_push', {
          p_household_id: householdId, p_subscription: value.toJSON(),
        }, signal)
        try {
          await register(subscription)
        } catch (error) {
          if (!(error instanceof AuthError) || error.code !== 'subscription_conflict') throw error
          // A previous pairing in this browser can still own the old endpoint.
          await subscription.unsubscribe()
          subscription = await subscribe()
          await register(subscription)
        }
        const result = await setEnabled(true)
        confirmed.current = JSON.stringify(subscription.toJSON())
        setRemote(result)
        setStatus(result.subscribed ? 'ready' : 'renew')
      })
    } catch {
      setStatus('failed')
    } finally {
      working.current = false
      setBusy(false)
      endChange()
    }
  }

  const visibleStatus = availability ?? (Notification.permission === 'denied' ? 'denied' : status)
  const canEnable = registration && availability === null && visibleStatus !== 'denied' && visibleStatus !== 'ready'
  const canDisable = remote?.enabled && (remote.subscribed || remote.permission === 'granted')

  return (
    <section className="page-card" aria-labelledby="push-heading">
      <div className="page-content auth-panel">
        <h2 id="push-heading">{copy.heading}</h2>
        <output>{busy ? copy.updating : copy[visibleStatus]}</output>
        {canEnable && (
          <button type="button" onClick={() => void change(true)} disabled={busy}>
            {visibleStatus === 'renew' || visibleStatus === 'failed' ? copy.reconnect : copy.enable}
          </button>
        )}
        {canDisable && (
          <button type="button" onClick={() => void change(false)} disabled={busy}>{copy.disable}</button>
        )}
      </div>
    </section>
  )
}
