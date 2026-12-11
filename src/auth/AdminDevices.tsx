import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod'
import { AdminPanelStatus } from '../admin/AdminPanelStatus'
import { useAdminPanel, type AdminPanelProps, type AdminRetry } from '../admin/useAdminPanel'
import { adminAuth } from './auth'
import { count, instant, nonempty } from '../validation'

const deviceSchema = z.object({
  deviceId: nonempty, name: z.string(), lastSeenAt: instant.nullable(), revokedAt: instant.nullable(),
})
type Device = z.infer<typeof deviceSchema>
const deviceList = z.object({ revision: count, devices: z.array(deviceSchema) })
const issuedCode = z.object({ challengeId: nonempty, code: nonempty, expiresAt: instant })
type IssuedCode = z.infer<typeof issuedCode>
const deviceReceipt = z.object({ deviceId: nonempty, revision: count })
const deviceName = z.string().trim().min(1).max(80)
type DeviceChange =
  | { action: 'issue_code' }
  | { action: 'rename_device'; device: Device; name: string }
  | { action: 'revoke_device'; device: Device }

export function AdminDevices({ retrySlot, ...props }: AdminPanelProps & { retrySlot: AdminRetry }) {
  const { sessionId, householdId, timeZone } = props.access
  const [issued, setIssued] = useState<IssuedCode>()
  const load = useCallback(async (signal: AbortSignal) => deviceList.parse(await adminAuth.deviceRpc(sessionId, 'list_devices', {
    p_household_id: householdId,
  }, signal)), [sessionId, householdId])
  const panel = useAdminPanel(['devices'], load, props, retrySlot)
  const list = panel.data
  const dateTime = new Intl.DateTimeFormat('sr-Latn', { dateStyle: 'medium', timeStyle: 'medium', timeZone })

  useEffect(() => {
    if (!issued) return
    const timer = window.setTimeout(() => setIssued(undefined), Math.max(0, Date.parse(issued.expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [issued])

  function change(value: DeviceChange) {
    if (!list || panel.disabled) return
    const args = {
      p_household_id: householdId,
      p_operation_id: crypto.randomUUID(),
      p_expected_revision: list.revision,
    }
    if (value.action === 'issue_code') {
      setIssued(undefined)
      panel.submit({
        run: async () => { setIssued(issuedCode.parse(await adminAuth.deviceRpc(sessionId, 'issue_code', args))) },
        success: 'Kod za povezivanje je spreman.',
        uncertain: 'Kod nije primljen. Napravite novi kod da zamenite prethodni.',
      })
      return
    }

    const { action, device } = value
    const request = {
      ...args,
      p_device_id: device.deviceId,
      ...(action === 'rename_device' && { p_name: value.name }),
    }
    panel.submit({
      run: async () => { deviceReceipt.parse(await adminAuth.deviceRpc(sessionId, action, request)) },
      success: action === 'rename_device' ? 'Naziv uređaja je sačuvan.' : 'Pristup uređaju je opozvan.',
      retryable: true,
    })
  }

  const pairingLink = issued ? new URL('/', location.origin) : null
  if (issued && pairingLink) pairingLink.searchParams.set('challenge', issued.challengeId)

  return (
    <section className="admin-section" aria-labelledby="devices-heading">
      <h2 id="devices-heading">Uređaji</h2>
      <div className="admin-actions">
        <button type="button" disabled={panel.disabled} onClick={() => change({ action: 'issue_code' })}>
          Napravi kod za povezivanje
        </button>
      </div>
      {list && issued && pairingLink && (
        <div className="admin-fields">
          <p>Otvorite vezu na novom uređaju i unesite kod i naziv uređaja.</p>
          <label>Veza za povezivanje <input value={pairingLink.href} readOnly onFocus={(event) => event.currentTarget.select()} /></label>
          <p>Kod za povezivanje: <code>{issued.code}</code></p>
          <p>Ističe: <time dateTime={issued.expiresAt}>{dateTime.format(new Date(issued.expiresAt))}</time> ({timeZone}).</p>
        </div>
      )}
      <AdminPanelStatus panel={panel} />
      {list?.devices.length === 0 && <p>Nema povezanih uređaja.</p>}
      {list && list.devices.length > 0 && (
        <ul className="admin-list">
          {list.devices.map((device) => (
            <li key={device.deviceId}>
              <h3>{device.name}</h3>
              <p>Status: {device.revokedAt ? 'Pristup opozvan' : 'Aktivan'}</p>
              {device.revokedAt && <p>Opozvan: <time dateTime={device.revokedAt}>{dateTime.format(new Date(device.revokedAt))}</time></p>}
              <p>Poslednja aktivnost: {device.lastSeenAt
                ? <time dateTime={device.lastSeenAt}>{dateTime.format(new Date(device.lastSeenAt))}</time>
                : 'Nema zabeležene aktivnosti'}</p>
              {!device.revokedAt && (
                <form className="admin-fields-row" key={`${device.name}/${list.revision}`} aria-label={`Preimenuj uređaj: ${device.name}`} onSubmit={(event) => {
                  event.preventDefault()
                  const input = event.currentTarget.elements.namedItem('name') as HTMLInputElement
                  const { data: name } = deviceName.safeParse(input.value)
                  if (name === undefined) {
                    input.setCustomValidity('Unesite naziv uređaja.')
                    input.reportValidity()
                    return
                  }
                  if (name !== device.name) change({ action: 'rename_device', device, name })
                }}>
                  <label>Naziv uređaja <input name="name" defaultValue={device.name} maxLength={80} required disabled={panel.disabled}
                    onInput={(event) => event.currentTarget.setCustomValidity('')} /></label>
                  <button disabled={panel.disabled}>Sačuvaj naziv</button>
                  <button type="button" disabled={panel.disabled} onClick={() => {
                    if (window.confirm(`Opozvati pristup uređaju „${device.name}”? Uređaj će morati ponovo da se poveže.`)) {
                      change({ action: 'revoke_device', device })
                    }
                  }}>Opozovi pristup</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
