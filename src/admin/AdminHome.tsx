import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AdminDevices } from '../auth/AdminDevices'
import { adminAuth } from '../auth/auth'
import { sr } from '../copy/sr-Latn'
import { AdminNotifications } from '../notifications/AdminNotifications'
import { confirmNotificationDraftDiscard } from '../notifications/NotificationEditors'
import { AdminDayStatus, AdminTaskHistory } from './AdminDates'
import { AdminTasks, type createTaskDrafts } from './AdminTasks'
import type { Task } from './calendar'
import type { AdminPanelProps, AdminRetry } from './useAdminPanel'

const AdminAnalytics = lazy(() => import('./AdminAnalytics').then(({ AdminAnalytics }) => ({ default: AdminAnalytics })))

const views = [
  { id: 'tasks', label: sr.adminViews.tasks },
  { id: 'days', label: sr.adminViews.days },
  { id: 'analytics', label: sr.adminViews.analytics },
  { id: 'devices', label: sr.adminViews.devices },
  { id: 'notifications', label: sr.adminViews.notifications },
] as const
type View = typeof views[number]['id'] | 'history'

export function AdminHome({ retries, taskDrafts, history, onHistory, ...props }: AdminPanelProps & {
  retries: Record<'tasks' | 'days' | 'history' | 'devices' | 'notifications', AdminRetry>
  taskDrafts: ReturnType<typeof createTaskDrafts>
  history?: Task
  onHistory: (task: Task) => void
}) {
  const initialView = (['devices', 'notifications', 'tasks', 'days', 'history'] as const)
    .find((view) => (retries[view].get() || retries[view].getReview()) && (view !== 'history' || history)) ?? 'tasks'
  const [view, setView] = useState<View>(initialView)
  const [deviceView, setDeviceView] = useState<'access' | 'push'>('access')
  const [opened, setOpened] = useState<ReadonlySet<View>>(() => new Set(['tasks', initialView]))
  const pendingCorrection = useSyncExternalStore(retries.history.subscribe,
    () => Boolean(retries.history.get() || retries.history.getReview()))
  const historyView = useRef<HTMLDivElement>(null)
  const notificationView = useRef<HTMLDivElement>(null)
  const focusHistory = useRef(false)
  const showDevicePush = view === 'devices' && deviceView === 'push'
  const showNotifications = view === 'notifications' || showDevicePush

  useEffect(() => {
    if (view === 'history' && focusHistory.current) {
      focusHistory.current = false
      historyView.current?.focus()
    }
  }, [view])

  function show(next: View) {
    if (view === 'notifications' && next !== view && !confirmNotificationDraftDiscard(notificationView.current)) return
    setOpened((previous) => new Set([...previous, next]))
    setView(next)
  }

  return (
    <div className="admin-home" lang="sr-Latn">
      <nav aria-label={sr.adminViews.navigation} className="admin-actions">
        {views.map(({ id, label }) => (
          <button className="nav-link" type="button" key={id} aria-current={view === id ? 'true' : undefined}
            data-active={view === id} onClick={() => show(id)}>{label}</button>
        ))}
        {history && <button className="nav-link" type="button" aria-current={view === 'history' ? 'true' : undefined}
          data-active={view === 'history'} onClick={() => show('history')}>{sr.adminViews.history}</button>}
      </nav>
      <div hidden={view !== 'tasks'}>
        <AdminTasks {...props} visible={view === 'tasks'} retrySlot={retries.tasks} taskDrafts={taskDrafts}
          historyLockedTo={pendingCorrection ? history?.id : undefined} onHistory={(task) => {
          focusHistory.current = true
          onHistory(task)
          show('history')
        }} />
      </div>
      {opened.has('days') && <div hidden={view !== 'days'}><AdminDayStatus {...props} visible={view === 'days'} retrySlot={retries.days} /></div>}
      {opened.has('devices') && <div hidden={view !== 'devices'}>
        <nav className="admin-actions" aria-label="Upravljanje uređajima">
          <button type="button" className="nav-link" data-active={deviceView === 'access'} aria-pressed={deviceView === 'access'}
            onClick={() => setDeviceView('access')}>Povezivanje i pristup</button>
          <button type="button" className="nav-link" data-active={deviceView === 'push'} aria-pressed={deviceView === 'push'}
            onClick={() => setDeviceView('push')}>Push obaveštenja</button>
        </nav>
        <div hidden={deviceView !== 'access'}>
          <AdminDevices {...props} visible={view === 'devices' && deviceView === 'access'} retrySlot={retries.devices} />
        </div>
      </div>}
      {opened.has('analytics') && <div hidden={view !== 'analytics'}>
        <Suspense fallback={<output>Učitavanje analitike…</output>}>
          <AdminAnalytics {...props} visible={view === 'analytics'} />
        </Suspense>
      </div>}
      {(opened.has('notifications') || showDevicePush) && <div ref={notificationView}>
        <AdminNotifications {...props} visible={showNotifications}
          devicesOnly={showDevicePush} rpc={adminAuth.notificationRpc} retrySlot={retries.notifications} />
      </div>}
      {history && <div hidden={view !== 'history'} ref={historyView} tabIndex={-1}>
        <AdminTaskHistory key={history.id} {...props} visible={view === 'history'} task={history} retrySlot={retries.history} />
      </div>}
    </div>
  )
}
