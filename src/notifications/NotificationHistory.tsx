import { useCallback, useState } from 'react'
import { AdminPanelStatus } from '../admin/AdminPanelStatus'
import { useAdminPanel, type AdminPanelProps } from '../admin/useAdminPanel'
import { deliveryTypes, formatInstant, historyFilters, reasonLabel, statuses, type DeviceLabel, type notificationCaller } from './adminData'

function FilterOptions({ options }: { options: Record<string, string> }) {
  return Object.entries(options).map(([value, label]) => <option key={value} value={value}>{label}</option>)
}

export function NotificationHistory({ call, ...props }: AdminPanelProps & { call: ReturnType<typeof notificationCaller> }) {
  const { timeZone } = props.access
  const [filters, setFilters] = useState<{
    p_first_date?: string | null; p_last_date?: string | null; p_status?: string | null
    p_device_id?: string | null; p_type?: string | null
  }>({})
  const [cursors, setCursors] = useState<(string | null)[]>([null])
  const [devices, setDevices] = useState<DeviceLabel[]>([])
  const [message, setMessage] = useState('')
  const cursor = cursors.at(-1)
  const load = useCallback((signal: AbortSignal) =>
    call('read_delivery_history', { ...filters, p_cursor: cursor }, signal), [call, cursor, filters])
  const panel = useAdminPanel(['delivery-history', filters, cursor], load, props)
  const history = panel.data
  if (history && devices !== history.devices) setDevices(history.devices)

  return (
    <>
      <h3>Istorija slanja</h3>
      <p>„Prihvaćena od push servisa” znači da je servis prihvatio zahtev. Prijem ili prikaz na uređaju nisu potvrđeni.</p>
      <p>Vremenska zona prikaza: {timeZone}.</p>
      <form className="admin-fields-row" key={JSON.stringify(filters)} onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const firstDate = String(data.get('firstDate'))
        const lastDate = String(data.get('lastDate'))
        if (firstDate && lastDate && firstDate > lastDate) {
          setMessage('Završni datum mora biti isti ili kasniji od početnog.')
          return
        }
        const parsed = historyFilters.safeParse({
          p_first_date: firstDate || null, p_last_date: lastDate || null,
          p_status: String(data.get('status') ?? '') || null, p_device_id: String(data.get('device') ?? '') || null,
          p_type: String(data.get('type') ?? '') || null,
        })
        if (!parsed.success || (parsed.data.p_device_id && !devices.some(({ id }) => id === parsed.data.p_device_id))) {
          setMessage('Proverite unete filtere.')
          return
        }
        setMessage('')
        setFilters(parsed.data)
        setCursors([null])
      }}>
        <label>Zakazano od <input name="firstDate" type="date" max="9999-12-31" defaultValue={filters.p_first_date ?? ''} disabled={panel.busy} /></label>
        <label>Zakazano do <input name="lastDate" type="date" max="9999-12-31" defaultValue={filters.p_last_date ?? ''} disabled={panel.busy} /></label>
        <label>Status <select name="status" defaultValue={filters.p_status ?? ''} disabled={panel.busy}>
          <option value="">Svi statusi</option><FilterOptions options={statuses} />
        </select></label>
        <label>Uređaj <select name="device" defaultValue={filters.p_device_id ?? ''} disabled={panel.busy}>
          <option value="">Svi uređaji</option>
          {devices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Tip <select name="type" defaultValue={filters.p_type ?? ''} disabled={panel.busy}>
          <option value="">Svi tipovi</option><FilterOptions options={deliveryTypes} />
        </select></label>
        <button disabled={panel.busy}>Primeni filtere</button>
      </form>
      {message && <p role="alert">{message}</p>}
      <AdminPanelStatus panel={panel} />
      {history && (
        <>
          {!history.rows.length && <p>Nema zapisa za izabrane filtere.</p>}
          <ul className="admin-list">{history.rows.map((row) => (
            <li key={row.id}>
              <h3>{row.name}</h3>
              <p>{deliveryTypes[row.type]} · {statuses[row.status]}</p>
              {row.title && <p><strong>{row.title}</strong></p>}
              {row.body && <p>{row.body}</p>}
              <dl>
                <dt>Uređaj</dt><dd>{row.deviceName}</dd>
                <dt>Zakazano vreme</dt><dd>{formatInstant(row.scheduledAt, timeZone)}</dd>
                <dt>Vreme izvršavanja</dt><dd>{formatInstant(row.executedAt, timeZone)}</dd>
                <dt>Broj pokušaja slanja</dt><dd>{row.attempts}</dd>
                {row.reason && <><dt>Razlog</dt><dd>{reasonLabel(row.reason)}</dd></>}
              </dl>
            </li>
          ))}</ul>
          <div className="admin-actions">
            <button type="button" disabled={panel.busy || cursors.length === 1}
              onClick={() => setCursors(cursors.slice(0, -1))}>Prethodna strana</button>
            <span>Strana {cursors.length}</span>
            <button type="button" disabled={panel.busy || !history.nextCursor}
              onClick={() => setCursors([...cursors, history.nextCursor])}>Sledeća strana</button>
          </div>
        </>
      )}
    </>
  )
}
