import { hasPendingAppChanges } from './pendingChanges'
import { sr } from '../copy/sr-Latn'

const copy = sr.appUpdate

export function watchAppUpdates(report: (message: string) => void) {
  const workers = navigator.serviceWorker
  let controller = workers.controller
  let registration: ServiceWorkerRegistration | undefined
  let installing: ServiceWorker | null = null
  let activating: ServiceWorker | null = null
  let manual = false
  let checkingManually = false
  let changed = false
  let stopped = false
  let reloading = false
  let retry: number | undefined
  let check: Promise<unknown> | undefined

  function applyUpdate() {
    window.clearTimeout(retry)
    if (stopped || reloading || document.visibilityState !== 'visible') return
    const waiting = registration?.waiting
    if (!waiting && !changed && !manual) return
    if (hasPendingAppChanges()) {
      report(waiting || changed ? copy.pendingUpdate : copy.pendingRefresh)
      retry = window.setTimeout(applyUpdate, 1000)
      return
    }
    if (waiting && !changed) {
      report(copy.applying)
      if (activating !== waiting) {
        activating = waiting
        waiting.postMessage('dado:activate-update')
      }
      return
    }
    if (manual && !changed && (checkingManually || registration?.installing || activating)) return
    reloading = true
    location.reload()
  }

  function onControllerChange() {
    const current = workers.controller
    if (current && current !== controller) {
      changed = changed || Boolean(controller) || Boolean(activating)
      activating = null
    }
    controller = current
    applyUpdate()
  }

  function onInstallState() {
    if (installing?.state === 'redundant') {
      if (activating === installing) activating = null
      if (manual && !registration?.waiting && !changed) {
        manual = false
        report(copy.installFailed)
      }
    }
    applyUpdate()
  }

  function watchInstall() {
    installing?.removeEventListener('statechange', onInstallState)
    installing = registration?.installing ?? registration?.waiting ?? null
    installing?.addEventListener('statechange', onInstallState)
    applyUpdate()
  }

  const registered = workers.register('/service-worker.js', { updateViaCache: 'none' }).then((value) => {
    if (stopped) return
    registration = value
    registration.addEventListener('updatefound', watchInstall)
    watchInstall()
  }).catch(() => {
    if (!stopped) report(copy.offlineUnavailable)
  })

  function checkForUpdate() {
    if (!registration || !navigator.onLine || stopped) return Promise.resolve()
    // Reuse a foreground or reconnect check if a manual check happens at the same time.
    check ??= registration.update().finally(() => { check = undefined })
    return check
  }

  function onForeground() {
    if (document.visibilityState !== 'visible') return
    // Resume handlers can revoke or retain session-scoped holds before activation.
    queueMicrotask(() => {
      if (stopped || document.visibilityState !== 'visible') return
      onControllerChange()
      void checkForUpdate().catch(() => { /* Keep using the installed shell. */ })
    })
  }

  async function refresh() {
    if (manual || reloading) return
    if (hasPendingAppChanges()) {
      report(copy.pendingRefresh)
      return
    }
    manual = true
    checkingManually = true
    report(copy.checking)
    try {
      await registered
      if (!registration?.waiting) await checkForUpdate()
    } catch {
      // The current public shell can still reload when the update server is unreachable.
    } finally {
      checkingManually = false
    }
    if (!workers.controller && !registration?.waiting && !navigator.onLine) {
      manual = false
      if (!stopped) report(copy.reconnect)
      return
    }
    applyUpdate()
  }

  workers.addEventListener('controllerchange', onControllerChange)
  document.addEventListener('visibilitychange', onForeground)
  window.addEventListener('online', onForeground)
  window.addEventListener('pageshow', onForeground)
  const interval = window.setInterval(onForeground, 60 * 60 * 1000)

  return {
    refresh,
    stop() {
      stopped = true
      window.clearTimeout(retry)
      window.clearInterval(interval)
      workers.removeEventListener('controllerchange', onControllerChange)
      document.removeEventListener('visibilitychange', onForeground)
      window.removeEventListener('online', onForeground)
      window.removeEventListener('pageshow', onForeground)
      registration?.removeEventListener('updatefound', watchInstall)
      installing?.removeEventListener('statechange', onInstallState)
    },
  }
}
