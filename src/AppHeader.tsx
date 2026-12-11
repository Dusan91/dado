import { useEffect, useRef, useState } from 'react'
import dadoLogo from '../assets/dado-logo.png'
import { sr } from './copy/sr-Latn'
import { ThemePicker } from './ThemePicker'

export function AppHeader({ authorized, busy, signOut }: {
  authorized: boolean
  busy: boolean
  signOut: () => void
}) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  function closeAndFocus() {
    setOpen(false)
    trigger.current?.focus()
  }

  useEffect(() => {
    if (!open) return

    function onClick(event: MouseEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') closeAndFocus()
    }

    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <header className="app-header">
      <a href="/" className="brand" aria-labelledby="brand-name">
        <img src={dadoLogo} alt="" width="48" height="48" />
        <div>
          <p id="brand-name" className="brand-name">{sr.brand}</p>
          <p lang="en" className="brand-tagline">{sr.tagline}</p>
        </div>
      </a>
      <div className="key-menu" ref={menu}>
        <button
          className="key-menu-trigger"
          type="button"
          ref={trigger}
          aria-label={sr.keyMenu}
          aria-expanded={open}
          aria-controls="key-menu"
          onClick={() => setOpen(!open)}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15.5 14a5.5 5.5 0 1 0-5.2-7.3L3 14v5h5v-3h3l2.3-2.3c.7.2 1.4.3 2.2.3Z" />
            <path d="M16.5 7.5h.01" />
          </svg>
        </button>
        <div id="key-menu" className="key-menu-panel" hidden={!open}>
          <ThemePicker onSelect={closeAndFocus} />
          {authorized ? (
            <>
              <a href="/admin" className="nav-link" onClick={closeAndFocus}>{sr.administration}</a>
              <button className="nav-link" type="button" disabled={busy} onClick={() => {
                closeAndFocus()
                signOut()
              }}>{sr.adminAuth.signOut}</button>
            </>
          ) : !busy && (
            <a href="/admin/login" className="nav-link" onClick={closeAndFocus}>{sr.adminAuth.signIn}</a>
          )}
        </div>
      </div>
    </header>
  )
}
