import { useCallback, useMemo, useState } from 'react'
import { AdminPanelStatus } from '../admin/AdminPanelStatus'
import { createAdminRetry, useAdminPanel, type AdminRetry } from '../admin/useAdminPanel'
import { confirmNotificationDraftDiscard, NotificationSchedules, NotificationTemplates } from './NotificationEditors'
import { NotificationHistory } from './NotificationHistory'
import {
  formatInstant, notificationCaller, notificationWrite, permissions, testWrite,
  type Change, type Config, type NotificationAdminProps, type Overview,
} from './adminData'

const views = [
  { id: 'overview', label: 'Pregled' }, { id: 'schedules', label: 'Raspored' },
  { id: 'templates', label: 'Šabloni' }, { id: 'devices', label: 'Uređaji' },
  { id: 'history', label: 'Istorija slanja' },
] as const

function NotificationOverview({ overview, timeZone }: { overview: Overview; timeZone: string }) {
  return (
    <>
      <h3>Pregled obaveštenja</h3>
      <dl className="admin-list">
        <div><dt>Aktivna zakazana pravila</dt><dd>{overview.activeSchedules}</dd></div>
        <div><dt>Uređaji sa aktivnim push obaveštenjima</dt><dd>{overview.activeDevices}</dd></div>
        <div><dt>Prihvaćena od push servisa</dt><dd>{overview.sent}</dd></div>
        <div><dt>Preskočena</dt><dd>{overview.skipped}</dd></div>
        <div><dt>Neuspešna</dt><dd>{overview.failed}</dd></div>
        <div><dt>Sledeći zakazani termin ({timeZone})</dt>
          <dd>{overview.nextSend ? `${overview.nextSend.name} · ${formatInstant(overview.nextSend.instant, timeZone)}` : 'Nema zakazanog termina.'}</dd></div>
      </dl>
      <p>Primaoci i uslovi proveravaju se pri slanju. Prihvatanje od push servisa ne potvrđuje prijem na uređaju.</p>
    </>
  )
}

function NotificationDevices({ config, timeZone, disabled, onDisable, onTest }: {
  config: Config; timeZone: string; disabled: boolean; onDisable: (id: string) => void
  onTest: (deviceId: string, templateId: string) => void
}) {
  return (
    <>
      <h3>Push status uređaja</h3>
      <p>Dozvola prikazuje poslednje prijavljeno stanje na uređaju.</p>
      {!config.devices.length && <p>Nema autorizovanih uređaja.</p>}
      <ul className="admin-list">{config.devices.map((device) => (
        <li key={device.id}>
          <h3>{device.name}</h3>
          <dl>
            <dt>Dozvola</dt><dd>{permissions[device.permission]}</dd>
            <dt>Push obaveštenja</dt><dd>{device.enabled ? 'Uključena' : 'Isključena'}</dd>
            <dt>Aktivna pretplata</dt><dd>{device.subscribed ? 'Da' : 'Ne'}</dd>
            <dt>Poslednje prihvatanje od push servisa ({timeZone})</dt><dd>{formatInstant(device.lastAccepted, timeZone)}</dd>
          </dl>
          {device.enabled && <div className="admin-actions">
            <button type="button" disabled={disabled} onClick={() => {
              if (window.confirm(`Isključiti push obaveštenja za uređaj „${device.name}”?`)) onDisable(device.id)
            }}>Isključi push obaveštenja</button>
          </div>}
          {device.enabled && device.subscribed && device.permission === 'granted' && config.templates.length > 0 && (
            <form className="admin-fields-row" onSubmit={(event) => {
              event.preventDefault()
               const templateId = String(new FormData(event.currentTarget).get('template'))
               onTest(device.id, templateId)
               event.currentTarget.reset()
            }}>
              <label>Šablon za probno slanje <select name="template" disabled={disabled} required defaultValue="">
                <option value="" disabled>Izaberite šablon</option>
                {config.templates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select></label>
              <button disabled={disabled}>Pošalji probno obaveštenje</button>
            </form>
          )}
        </li>
      ))}</ul>
    </>
  )
}

function NotificationPanel(props: NotificationAdminProps & { retrySlot: AdminRetry; devicesOnly?: boolean }) {
  const { access, onAccessError, rpc, retrySlot } = props
  const { sessionId, householdId, timeZone } = access
  const [selectedView, setView] = useState<typeof views[number]['id']>('overview')
  const view = props.devicesOnly ? 'devices' : selectedView
  const call = useMemo(() => notificationCaller(sessionId, householdId, rpc), [sessionId, householdId, rpc])
  const load = useCallback(async (signal: AbortSignal) => {
    const config = await call('read_notification_config', {}, signal)
    const overview = await call('read_notification_overview', {}, signal)
    return { config, overview }
  }, [call])
  const panel = useAdminPanel(['notification-config-and-overview'], load, props, retrySlot)
  const data = panel.data

  function save(change: Change) {
    if (data && !panel.disabled) panel.submit(notificationWrite(call, data.config.revision, change))
  }

  const editor = { disabled: panel.disabled, call, timeZone, onAccessError, save }
  return (
    <section className="admin-section" lang="sr-Latn" aria-labelledby="notification-admin-heading">
      <h2 id="notification-admin-heading">{props.devicesOnly ? 'Obaveštenja na uređajima' : 'Obaveštenja'}</h2>
      {!props.devicesOnly && <nav className="admin-actions" aria-label="Administracija obaveštenja">
        {views.map(({ id, label }) => (
          <button type="button" className="nav-link" key={id} data-active={view === id}
            aria-current={view === id ? 'true' : undefined} onClick={(event) => {
              if (id !== view && confirmNotificationDraftDiscard(event.currentTarget.closest('section'))) setView(id)
            }}>{label}</button>
        ))}
      </nav>}
      {(view !== 'history' || panel.retry) && <AdminPanelStatus panel={panel} />}
      {data && view === 'overview' && <NotificationOverview overview={data.overview} timeZone={timeZone} />}
      {data && view === 'schedules' && <NotificationSchedules config={data.config} overview={data.overview} {...editor} />}
      {data && view === 'templates' && <NotificationTemplates config={data.config} {...editor} />}
      {data && view === 'devices' && <NotificationDevices config={data.config} timeZone={timeZone} disabled={panel.disabled}
        onDisable={(id) => save({ kind: 'disableDevicePush', payload: { id } })}
        onTest={(id, templateId) => {
          if (!panel.disabled && data.config.devices.some((device) => device.id === id)
            && data.config.templates.some((template) => template.id === templateId)) panel.submit(testWrite(call, id, templateId))
        }} />}
      {view === 'history' && <NotificationHistory call={call} access={access} onAccessError={onAccessError} />}
    </section>
  )
}

export function AdminNotifications({ retrySlot, ...props }: NotificationAdminProps & { retrySlot?: AdminRetry; devicesOnly?: boolean }) {
  const [localRetry] = useState(createAdminRetry)
  if (props.visible === false) return null
  return <NotificationPanel key={`${props.access.sessionId}/${props.access.householdId}`}
    {...props} retrySlot={retrySlot ?? localRetry} />
}

export type { NotificationAdminRpc } from './adminData'
