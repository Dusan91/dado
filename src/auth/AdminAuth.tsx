import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { resetPath } from '../routes'
import { beginAppChange } from '../pwa/pendingChanges'
import { adminAuth, AuthError, authConfigured, isAccessDenied, turnstileSiteKey, type AdminAccess } from './auth'
import { AdminHome } from '../admin/AdminHome'
import { createTaskDrafts } from '../admin/AdminTasks'
import type { Task } from '../admin/calendar'
import { createAdminRetry } from '../admin/useAdminPanel'
import { queryClient } from '../queryClient'
import { Captcha } from './Captcha'
import { sr } from '../copy/sr-Latn'

const signedOut: AdminAccess = { step: 'signedOut' }
const copy = sr.adminAuth

function matchesEnrollment(access: AdminAccess, enrollment: { sessionId: string; id: string }) {
  return access.step === 'enroll' && access.sessionId === enrollment.sessionId
    && access.pendingFactorIds.includes(enrollment.id)
}

function errorMessage(error: unknown, fallback: string) {
  if (!(error instanceof AuthError)) return fallback
  switch (error.code) {
    case 'email_not_confirmed': return copy.emailUnverified
    case 'invalid_credentials': return copy.invalidCredentials
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
    case 'rate_limit': return copy.throttled
    case 'mfa_verification_failed': return copy.invalidCode
    case 'weak_password': return copy.weakPassword
    case 'same_password': return copy.samePassword
    default: return fallback
  }
}

export type AdminAuthView = {
  pathname: string
  authorized: boolean
  busy: boolean
  signOut: () => void
  panel?: ReactNode
}

export function AdminAuth({ pathname, adminRoute, View }: {
  pathname: string
  adminRoute: boolean
  View: (view: AdminAuthView) => ReactNode
}) {
  const [access, setAccess] = useState<AdminAccess | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [ambiguous, setAmbiguous] = useState(false)
  const [resetLinkFailed, setResetLinkFailed] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [requestReset, setRequestReset] = useState(false)
  const [captchaToken, setCaptchaToken] = useState('')
  const [captchaAttempt, setCaptchaAttempt] = useState(0)
  const [enrollment, setEnrollment] = useState<{ sessionId: string; id: string; secret: string }>()
  const operation = useRef(false)
  const pageSuspended = useRef(false)
  const checkVersion = useRef(0)
  const validatedSession = useRef<string | undefined>(undefined)
  const queryScope = useRef<string | undefined>(undefined)
  const [taskDrafts] = useState(createTaskDrafts)
  const [retries] = useState(() => ({
    tasks: createAdminRetry(),
    days: createAdminRetry(),
    history: createAdminRetry(),
    devices: createAdminRetry(),
    notifications: createAdminRetry(),
  }))
  const [historySelection, setHistorySelection] = useState<{ scope: string; task: Task }>()
  const callback = useRef(pathname === resetPath && (location.search || location.hash)
    ? new URLSearchParams(location.search).get('code') ?? '' : null)

  useEffect(() => enrollment ? beginAppChange() : undefined, [enrollment])

  useEffect(() => {
    const slots = Object.values(retries)
    let endChange: (() => void) | undefined
    function updatePendingChange() {
      // The PWA can check for updates before access is restored and the panels remount.
      const { create, edit } = taskDrafts.get()
      if (create || edit || slots.some((slot) => slot.get() || slot.getReview())) {
        endChange ??= beginAppChange()
      } else {
        endChange?.()
        endChange = undefined
      }
    }
    const unsubscribe = [taskDrafts, ...slots].map((slot) => slot.subscribe(updatePendingChange))
    updatePendingChange()
    return () => {
      unsubscribe.forEach((stop) => stop())
      endChange?.()
    }
  }, [retries, taskDrafts])

  const clearPrivateState = useCallback(() => {
    queryClient.removeQueries({ queryKey: ['admin'] })
    queryScope.current = undefined
    validatedSession.current = undefined
    setEnrollment(undefined)
    taskDrafts.retainScope(undefined)
    for (const slot of Object.values(retries)) {
      slot.set(undefined)
      slot.setReview(undefined)
    }
    setHistorySelection(undefined)
  }, [retries, taskDrafts])

  const refresh = useCallback(async () => {
    if (pageSuspended.current || document.hidden || !navigator.onLine) return
    const version = ++checkVersion.current
    setAccess((current) => current?.step === 'enroll' ? null : current)
    try {
      const current = await adminAuth.access()
      if (version !== checkVersion.current) return
      if ((current.step === 'authorized' || current.step === 'enroll') && !adminAuth.isCurrent(current.sessionId)) {
        throw new AuthError('session_changed')
      }
      setEnrollment((previous) => previous && matchesEnrollment(current, previous) ? previous : undefined)
      const scope = current.step === 'authorized' ? `${current.sessionId}/${current.householdId}` : undefined
      if (queryScope.current !== scope) queryClient.removeQueries({ queryKey: ['admin'] })
      queryScope.current = scope
      validatedSession.current = current.step === 'authorized' || current.step === 'enroll' ? current.sessionId : undefined
      taskDrafts.retainScope(scope)
      for (const slot of Object.values(retries)) {
        if (slot.get()?.scope !== scope) slot.set(undefined)
        if (slot.getReview()?.scope !== scope) slot.setReview(undefined)
      }
      setHistorySelection((previous) => previous?.scope === scope ? previous : undefined)
      if (current.step === 'authorized' && (document.hidden || current.expiresAt <= Date.now())) {
        queryClient.removeQueries({ queryKey: ['admin'] })
        setAccess(null)
        setUnavailable(!document.hidden)
        return
      }
      setAccess(current)
      setUnavailable(false)
      setAmbiguous(false)
    } catch (error) {
      if (version !== checkVersion.current) return
      const sessionChanged = error instanceof AuthError && error.code === 'session_changed'
      if (sessionChanged || isAccessDenied(error)) clearPrivateState()
      else queryClient.removeQueries({ queryKey: ['admin'] })
      setAccess(sessionChanged ? signedOut : null)
      setUnavailable(!sessionChanged)
      setAmbiguous(error instanceof AuthError && error.code === 'ambiguous_household')
    }
  }, [clearPrivateState, retries, taskDrafts])

  const hideAccess = useCallback(() => {
    ++checkVersion.current
    queryClient.removeQueries({ queryKey: ['admin'] })
    setAccess(null)
    setUnavailable(false)
    setAmbiguous(false)
  }, [])

  const check = useCallback((resume = false) => {
    if (validatedSession.current && !adminAuth.isCurrent(validatedSession.current)) {
      hideAccess()
      clearPrivateState()
    }
    if (callback.current === null && (resume || !operation.current)) void refresh()
  }, [clearPrivateState, hideAccess, refresh])

  const recheckAccess = useCallback(() => {
    hideAccess()
    check(true)
  }, [hideAccess, check])

  const expiresAt = access?.step === 'authorized' ? access.expiresAt : undefined
  useEffect(() => {
    if (expiresAt === undefined) return
    const timer = window.setTimeout(recheckAccess, Math.max(0, expiresAt - Date.now()))
    const onFocus = () => {
      if (expiresAt <= Date.now()) recheckAccess()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [expiresAt, recheckAccess])

  useEffect(() => {
    if (!authConfigured) return

    const onStorage = (event: StorageEvent) => {
      if (event.key === adminAuth.storageKey || event.key === null) {
        recheckAccess()
      }
    }
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      pageSuspended.current = false
      recheckAccess()
    }
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      pageSuspended.current = true
      hideAccess()
    }
    const onVisibility = () => {
      if (document.hidden) {
        ++checkVersion.current
        queryClient.removeQueries({ queryKey: ['admin'] })
        setAccess((current) => current?.step === 'authorized' || current?.step === 'enroll' ? null : current)
      } else {
        recheckAccess()
      }
    }
    const onOffline = () => {
      hideAccess()
      setUnavailable(true)
    }

    if (callback.current !== null && !operation.current) {
      const code = callback.current
      operation.current = true
      const endChange = beginAppChange()
      history.replaceState(null, '', resetPath)
      void (async () => {
        try {
          if (!code) throw new AuthError('recovery_link')
          await adminAuth.recover(code)
          callback.current = null
          await refresh()
        } catch {
          setMessage(copy.invalidResetLink)
          setResetLinkFailed(true)
          setAccess(signedOut)
        } finally {
          operation.current = false
          endChange()
        }
      })()
    } else {
      check()
    }

    const interval = window.setInterval(check, 30_000)
    window.addEventListener('storage', onStorage)
    window.addEventListener('online', recheckAccess)
    window.addEventListener('offline', onOffline)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      queryClient.removeQueries({ queryKey: ['admin'] })
      window.clearInterval(interval)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('online', recheckAccess)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [check, hideAccess, recheckAccess, refresh])

  async function perform(action: () => Promise<void>, failure: string) {
    if (operation.current) return
    operation.current = true
    const endChange = beginAppChange()
    ++checkVersion.current
    setBusy(true)
    setMessage('')
    try {
      await action()
    } catch (error) {
      setMessage(errorMessage(error, failure))
    } finally {
      await refresh()
      setBusy(false)
      operation.current = false
      endChange()
    }
  }

  function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (operation.current || (turnstileSiteKey && !captchaToken)) return
    const form = event.currentTarget
    const data = new FormData(form)
    void perform(async () => {
      try {
        const email = String(data.get('email')).trim()
        if (requestReset) {
          await adminAuth.requestRecovery(email, captchaToken)
          setMessage(copy.recoverySent)
        } else {
          await adminAuth.signIn(email, String(data.get('password')), captchaToken)
          form.reset()
          if (pathname !== '/admin') location.replace('/admin')
        }
      } finally {
        setCaptchaToken('')
        setCaptchaAttempt((attempt) => attempt + 1)
      }
    }, requestReset ? copy.recoveryFailed : copy.signInFailed)
  }

  function signOut() {
    if (operation.current) return
    setEnrollment(undefined)
    void perform(async () => {
      setAccess(null)
      clearPrivateState()
      await adminAuth.signOut()
      if (pathname !== '/admin/login') location.replace('/admin/login')
    }, copy.signOutFailed)
  }

  function render(panel?: ReactNode) {
    return <View pathname={pathname} authorized={access?.step === 'authorized'} busy={busy} signOut={signOut} panel={panel} />
  }

  if (!adminRoute) return render(message && <output>{message}</output>)
  if (!authConfigured) return render(<output>{copy.unconfigured}</output>)
  if (resetLinkFailed) {
    return render(<p role="alert">{message} <a className="page-action" href="/admin/login">{copy.backToSignIn}</a></p>)
  }
  if (!access) {
    return render(unavailable
      ? (
        <div className="auth-panel">
          <output>{ambiguous ? copy.ambiguous : message || copy.unavailable}</output>
          <button type="button" disabled={busy} onClick={() => void refresh()}>{copy.retry}</button>
          <button type="button" disabled={busy} onClick={signOut}>{copy.signOut}</button>
        </div>
      )
      : <output>{copy.checking}</output>)
  }

  const { step } = access
  const scope = step === 'authorized' ? `${access.sessionId}/${access.householdId}` : undefined
  const activeEnrollment = enrollment && matchesEnrollment(access, enrollment) ? enrollment : undefined
  return render(
    <div className="auth-panel">
      {step === 'signedOut' && (
        <form onSubmit={submitCredentials}>
          <label>{copy.email} <input name="email" type="email" autoComplete="username" required /></label>
          {!requestReset && (
            <label>{copy.password} <input name="password" type="password" autoComplete="current-password" required /></label>
          )}
          {turnstileSiteKey && <Captcha key={captchaAttempt} onToken={setCaptchaToken} />}
          <button className="page-action" disabled={busy || Boolean(turnstileSiteKey && !captchaToken)}>
            {requestReset ? copy.sendReset : copy.signIn}
          </button>
          <button type="button" disabled={busy} onClick={() => {
            setMessage('')
            setRequestReset(!requestReset)
          }}>
            {requestReset ? copy.backToSignIn : copy.forgotPassword}
          </button>
        </form>
      )}
      {step === 'denied' && <output>{copy.denied}</output>}
      {step === 'authorized' && scope && pathname === '/admin' && (
        <AdminHome key={scope} access={access} onAccessError={recheckAccess} retries={retries} taskDrafts={taskDrafts}
          history={historySelection?.scope === scope ? historySelection.task : undefined}
          onHistory={(task) => setHistorySelection({ scope, task })} />
      )}
      {step === 'authorized' && pathname === '/admin/login' && <a className="page-action" href="/admin">{copy.openAdmin}</a>}
      {step === 'enroll' && !activeEnrollment && (
        <button className="page-action" type="button" disabled={busy} onClick={() => void perform(async () => {
          const factor = await adminAuth.enroll(access.sessionId)
          setEnrollment({ sessionId: access.sessionId, id: factor.id, secret: factor.totp.secret })
        }, copy.enrollFailed)}>{copy.enroll}</button>
      )}
      {(step === 'verify' || (step === 'enroll' && activeEnrollment)) && (
        <form data-app-refresh-blocked={activeEnrollment ? '' : undefined} onSubmit={(event) => {
          event.preventDefault()
          const form = event.currentTarget
          const data = new FormData(form)
          const factorId = step === 'verify' ? access.factorId : activeEnrollment?.id
          if (!factorId) return
          void perform(async () => {
            await adminAuth.verify(access.sessionId, factorId, String(data.get('code')))
            setEnrollment(undefined)
            form.reset()
          }, copy.verifyFailed)
        }}>
          {activeEnrollment && <p>{copy.setupKey} <code>{activeEnrollment.secret}</code></p>}
          <label>
            {copy.authenticatorCode}
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required />
          </label>
          <button className="page-action" disabled={busy}>{copy.verify}</button>
        </form>
      )}
      {step === 'reset' && (
        <form onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          const password = String(data.get('newPassword'))
          if (password !== data.get('confirmation')) {
            setMessage(copy.mismatch)
            return
          }
          void perform(async () => {
            const revoked = await adminAuth.changePassword(access.sessionId, password)
            setRequestReset(false)
            setMessage(revoked ? copy.passwordUpdated : copy.passwordUpdatedLocal)
          }, copy.passwordUpdateFailed)
        }}>
          <p>{copy.passwordRules}</p>
          <label>{copy.newPassword} <input name="newPassword" type="password" autoComplete="new-password" minLength={12} required /></label>
          <label>{copy.confirmPassword} <input name="confirmation" type="password" autoComplete="new-password" minLength={12} required /></label>
          <button className="page-action" disabled={busy}>{copy.updatePassword}</button>
        </form>
      )}
      {step !== 'signedOut' && step !== 'authorized' && (
        <button type="button" disabled={busy} onClick={signOut}>
          {copy.signOut}
        </button>
      )}
      {message && <output>{message}</output>}
    </div>
  )
}
