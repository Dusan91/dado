import { useEffect, useState } from 'react'
import { sr } from './copy/sr-Latn'

const themeStorageKey = 'dado-theme'

export function readTheme() {
  try {
    const theme = window.localStorage.getItem(themeStorageKey)
    if (theme === 'light' || theme === 'dark') {
      return theme
    }
  } catch {
    // Storage can be unavailable; fall back to the device preference.
  }
  return 'system'
}

export function ThemePicker({ onSelect }: { onSelect: () => void }) {
  const [theme, setTheme] = useState(readTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  return (
    <div className="theme-picker">
      <label htmlFor="theme">{sr.theme.label}</label>
      <select
        id="theme"
        value={theme}
        onChange={({ currentTarget }) => {
          const value = currentTarget.value
          if (value !== 'light' && value !== 'dark' && value !== 'system') {
            return
          }
          setTheme(value)
          try {
            window.localStorage.setItem(themeStorageKey, value)
          } catch {
            // The selection still applies for the current page.
          }
          onSelect()
        }}
      >
        <option value="system">{sr.theme.system}</option>
        <option value="light">{sr.theme.light}</option>
        <option value="dark">{sr.theme.dark}</option>
      </select>
    </div>
  )
}
