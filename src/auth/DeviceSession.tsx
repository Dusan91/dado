import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { beginAppChange } from '../pwa/pendingChanges'
import { DevicePush } from '../pwa/DevicePush'
import type { WeeklyData } from '../weekly/data'
import { createLiveWeeklyData } from '../weekly/liveData'
import { partitionKey, resolvePrivateBinding, sameIdentity } from '../weekly/privateStorage'
import { AuthError, authConfigured, deviceAuth, isAccessDenied, pairingChallenge, type DeviceAccess, type PairedIdentity, type PairingRequest } from './auth'
import { Captcha } from './Captcha'
import { Mascot } from '../rewards/Mascot'
import { sr } from '../copy/sr-Latn'

const copy = sr.pairing

type PendingPair = { sessionId: string; request: PairingRequest }

export function DeviceSession({ children }: { children: (data: WeeklyData) => ReactNode }) {
  const [access, setAccess] = useState<DeviceAccess | null>(null)
  const [data, setData] = useState<WeeklyData | null>(null)
  const adapter = useRef<{ binding: PairedIdentity; live: ReturnType<typeof createLiveWeeklyData> } | null>(null)
  const validation = useRef<AbortController | null>(null)
  const [connection, setConnection] = useState<'checking' | 'unavailable' | 'reconnecting' | 'offline'>('checking')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [captchaAttempt, setCaptchaAttempt] = useState(0)
  const [challengeId, setChallengeId] = useState(() => new URLSearchParams(location.search).get('challenge'))
  const version = useRef(0)
  const checking = useRef(false)
  const retryTimer = useRef<number | undefined>(undefined)
  const retryDelay = useRef(1000)
  const pairing = useRef<PendingPair | null>(null)
  const submitting = useRef(false)
  const invalidateChecks = useCallback(() => {
    ++version.current
    validation.current?.abort()
    checking.current = false
    window.clearTimeout(retryTimer.current)
    retryTimer.current = undefined
  }, [])

  const close = useCallback(() => {
    adapter.current?.live.close()
    adapter.current = null
    setData(null)
  }, [])

  const check = useCallback(async function checkAccess(captchaToken?: string) {
    invalidateChecks()
    const controller = new AbortController()
    validation.current = controller
    const { signal } = controller
    let identity: ReturnType<typeof deviceAuth.localIdentity>
    checking.current = true

    function retry() {
      window.clearTimeout(retryTimer.current)
      retryTimer.current = window.setTimeout(() => void checkAccess(), retryDelay.current)
      retryDelay.current = Math.min(retryDelay.current * 2, 30_000)
    }

    function show(binding: PairedIdentity) {
      const previous = adapter.current
      if (previous && partitionKey(previous.binding) === partitionKey(binding) && previous.binding.timeZone === binding.timeZone) {
        setData(previous.live.data)
        return previous.live
      }
      close()
      const live = createLiveWeeklyData(binding, (closeAdapter) => {
        if (adapter.current?.live !== live) return
        if (closeAdapter) {
          close()
          setAccess(null)
        }
        invalidateChecks()
        setConnection(navigator.onLine ? 'reconnecting' : 'offline')
        if (navigator.onLine) retry()
      }, () => { retryDelay.current = 1000 })
      adapter.current = { binding, live }
      setData(live.data)
      return live
    }

    try {
      identity = deviceAuth.localIdentity()
      if (adapter.current && !sameIdentity(adapter.current.binding, identity)) close()
      const restored = await resolvePrivateBinding({ signal })
      if (signal.aborted) return
      if (!navigator.onLine) {
        setAccess(null)
        setConnection('offline')
        if (restored) show(restored).suspend('offline')
        else close()
        return
      }
      const result = await deviceAuth.access(captchaToken, {
        async paired(validated) {
          if (signal.aborted) return
          const previous = adapter.current?.binding
          if (previous && (partitionKey(previous) !== partitionKey(validated) || previous.timeZone !== validated.timeZone)) close()
          await resolvePrivateBinding({ signal, validated })
        },
        async revoked(revoked) {
          if (adapter.current && sameIdentity(adapter.current.binding, revoked)) close()
          await resolvePrivateBinding({ revoked })
        },
      })
      if (signal.aborted) return
      if (result.status === 'paired') {
        show(result).resume(result.expiresAt)
        pairing.current = null
        const url = new URL(location.href)
        if (url.searchParams.has('challenge')) {
          url.searchParams.delete('challenge')
          history.replaceState(history.state, '', url)
          setChallengeId(null)
        }
      } else {
        close()
        await resolvePrivateBinding({ signal, unpairedSession: result.status === 'unpaired' ? result.sessionId : undefined })
        if (signal.aborted) return
      }
      setAccess(result)
      setConnection('checking')
    } catch (error) {
      if (signal.aborted) return
      adapter.current?.live.suspend(navigator.onLine ? 'temporary' : 'offline')
      setConnection('unavailable')
      setAccess((previous) => captchaToken && previous?.status === 'captcha' ? previous : null)
      if (captchaToken) setCaptchaAttempt((previous) => previous + 1)
      // Access can confirm an expired session and then fail to create a replacement.
      const denied = isAccessDenied(error)
      if (denied) close()
      const binding = await resolvePrivateBinding({ signal, denied: denied ? identity ?? undefined : undefined }).catch(() => null)
      if (signal.aborted) return
      if (!denied) {
        if (binding) show(binding).suspend(navigator.onLine ? 'temporary' : 'offline')
        else close()
      }
      if (navigator.onLine && (binding || identity) && !captchaToken) retry()
    } finally {
      if (!signal.aborted) checking.current = false
    }
  }, [close, invalidateChecks])

  const suspend = useCallback(() => {
    adapter.current?.live.suspend(navigator.onLine ? 'checking' : 'offline')
    setConnection('checking')
    void check()
  }, [check])

  const validate = useCallback(() => {
    if (!submitting.current && !checking.current && retryTimer.current === undefined) void check()
  }, [check])

  useEffect(() => {
    if (!authConfigured) return
    const onStorage = (event: StorageEvent) => {
      if (event.key !== deviceAuth.storageKey && event.key !== null) return
      if (adapter.current && sameIdentity(adapter.current.binding, deviceAuth.localIdentity())) return
      close()
      suspend()
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) suspend()
    }
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      invalidateChecks()
      adapter.current?.live.suspend('checking')
      setConnection('checking')
    }
    const onOffline = () => {
      suspend()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !submitting.current) suspend()
    }

    const interval = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') validate()
    }, 30_000)
    window.addEventListener('online', suspend)
    window.addEventListener('offline', onOffline)
    window.addEventListener('storage', onStorage)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('online', suspend)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [close, invalidateChecks, suspend, validate])

  useEffect(() => {
    if (!authConfigured) return
    const timer = window.setTimeout(() => void check(), 0)
    return () => {
      window.clearTimeout(timer)
      invalidateChecks()
      adapter.current?.live.close()
      adapter.current = null
    }
  }, [check, invalidateChecks])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || access?.status !== 'unpaired' || !challengeId) return
    const fields = new FormData(event.currentTarget)
    const code = String(fields.get('code')).trim()
    const deviceName = String(fields.get('name')).trim()
    if (!deviceName) {
      setMessage(copy.invalidName)
      return
    }
    const { sessionId } = access
    const previous = pairing.current
    const request = previous?.sessionId === sessionId && previous.request.challengeId === challengeId
      && previous.request.code === code && previous.request.deviceName === deviceName
      ? previous.request
      : { challengeId, code, deviceName, requestId: crypto.randomUUID() }
    pairing.current = { sessionId, request }
    submitting.current = true
    const endChange = beginAppChange()
    const attempt = ++version.current
    setBusy(true)
    setMessage('')
    try {
      await deviceAuth.pair(sessionId, request)
      pairing.current = null
      if (attempt === version.current) await check()
    } catch (error) {
      if (attempt !== version.current) return
      const problem = error instanceof AuthError ? error : null
      switch (problem?.code) {
        case 'invalid_code':
          pairing.current = null
          setMessage(copy.invalidCode)
          break
        case 'invalid_input':
          pairing.current = null
          setMessage(copy.invalidInput)
          break
        case 'throttled':
          setMessage(copy.throttled(problem.retryAfterSeconds))
          break
        case 'unauthenticated':
        case 'forbidden':
        case 'session_changed':
        case 'conflict':
          pairing.current = null
          setMessage(copy.pairFailed)
          suspend()
          break
        default:
          setMessage(copy.pairFailed)
      }
    } finally {
      submitting.current = false
      endChange()
      setBusy(false)
    }
  }

  if (data) return (
    <>
      {children(data)}
      {access?.status === 'paired' && <DevicePush key={partitionKey(access)} binding={access} />}
    </>
  )

  const hasChallenge = pairingChallenge.safeParse(challengeId).success
  return (
    <section className="page-card" aria-labelledby="pairing-heading">
      <div className="page-content auth-panel">
        <h1 id="pairing-heading">{authConfigured && !access ? copy.connectionTitle : copy.title}</h1>
        {!authConfigured && <p>{copy.configuration}</p>}
        {authConfigured && !access && connection === 'checking' && <output>{copy.checking}</output>}
        {connection !== 'checking' && (
          <>
            <output>{copy[connection === 'reconnecting' ? 'disconnected' : connection]}</output>
            {connection !== 'offline' && access?.status !== 'captcha' && <button type="button" onClick={() => void check()}>{copy.retry}</button>}
          </>
        )}
        {access?.status === 'captcha' && <Captcha key={captchaAttempt} onToken={check} />}
        {access?.status === 'unpaired' && (
          <>
            <p>{hasChallenge ? copy.instructions : copy.needLink}</p>
            {hasChallenge && (
              <form key={access.sessionId} onSubmit={(event) => void submit(event)}>
                <label>{copy.name} <input name="name" autoComplete="off" maxLength={80} required disabled={busy} /></label>
                <label>{copy.code} <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy} /></label>
                <button className="page-action" disabled={busy}>{busy ? copy.checking : copy.submit}</button>
              </form>
            )}
            {message && <p role="alert">{message}</p>}
          </>
        )}
      </div>
      {!access && <Mascot mood={connection === 'checking' ? 'loading' : connection === 'offline' ? 'offline' : 'ready'} />}
    </section>
  )
}
