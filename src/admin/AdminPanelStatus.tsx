import type { useAdminPanel } from './useAdminPanel'

export function AdminPanelStatus({ panel }: { panel: ReturnType<typeof useAdminPanel> }) {
  return (
    <div className="admin-status" data-app-refresh-blocked={panel.retry || panel.review ? '' : undefined}>
      <output>
        {panel.busy ? 'U toku…' : panel.message || (panel.retry ? 'Nije potvrđeno da je promena sačuvana.' : '')}
      </output>
      {panel.loadFailed && <p role="alert">Podaci nisu dostupni. Osvežite prikaz.</p>}
      <div className="admin-actions">
        <button type="button" disabled={panel.busy} onClick={() => void panel.refresh()}>Osveži podatke</button>
        {panel.retry && (
          <button type="button" disabled={panel.busy} onClick={panel.retryWrite}>Ponovi isti zahtev</button>
        )}
        {panel.review && (
          <button type="button" disabled={panel.busy || !panel.data} onClick={panel.acknowledge}>Pregledao/la sam izmene</button>
        )}
      </div>
    </div>
  )
}
