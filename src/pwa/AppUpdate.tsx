import { useEffect, useRef, useState } from 'react'
import { sr } from '../copy/sr-Latn'
import { watchAppUpdates } from './appUpdates'

export function AppUpdate() {
  const refresh = useRef<() => void>(undefined)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    const updates = watchAppUpdates(setMessage)
    refresh.current = updates.refresh
    return updates.stop
  }, [])

  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return null

  return (
    <footer className="app-update">
      <button className="page-action" type="button" onClick={() => refresh.current?.()}>{sr.appUpdate.refresh}</button>
      {message && <output>{message}</output>}
    </footer>
  )
}
