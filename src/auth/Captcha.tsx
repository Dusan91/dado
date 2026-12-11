import { useEffect, useRef, useState } from 'react'
import { turnstileSiteKey } from './auth'

type Turnstile = {
  render: (element: HTMLElement, options: {
    sitekey: string
    callback: (token: string) => void
    'expired-callback': () => void
    'error-callback': () => void
  }) => string
  remove: (widget: string) => void
}

let scriptLoad: Promise<Turnstile> | undefined

function loadTurnstile() {
  scriptLoad ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => {
      const { turnstile } = window as Window & { turnstile?: Turnstile }
      if (turnstile) resolve(turnstile)
      else {
        script.remove()
        reject(new Error('Turnstile did not initialize'))
      }
    }
    script.onerror = () => {
      script.remove()
      reject(new Error('Turnstile could not load'))
    }
    document.head.append(script)
  }).catch((error: unknown) => {
    scriptLoad = undefined
    throw error
  })
  return scriptLoad
}

export function Captcha({ onToken }: { onToken: (token: string) => void }) {
  const container = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const element = container.current
    const sitekey = turnstileSiteKey
    if (!element || !sitekey) return

    let active = true
    let remove: (() => void) | undefined
    void loadTurnstile().then((turnstile) => {
      if (!active) return
      const widget = turnstile.render(element, {
        sitekey,
        callback: (token) => {
          setFailed(false)
          onToken(token)
        },
        'expired-callback': () => onToken(''),
        'error-callback': () => {
          onToken('')
          setFailed(true)
        },
      })
      remove = () => turnstile.remove(widget)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => {
      active = false
      remove?.()
    }
  }, [attempt, onToken])

  return (
    <div>
      <div ref={container} />
      {failed && (
        <button type="button" onClick={() => {
          setFailed(false)
          setAttempt(attempt + 1)
        }}>
          Retry security check
        </button>
      )}
    </div>
  )
}
