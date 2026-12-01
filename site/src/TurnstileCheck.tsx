import { useEffect, useRef } from 'react'

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string
  remove: (id: string) => void
}
declare global { interface Window { turnstile?: Turnstile } }
let scriptReady: Promise<void> | undefined
function loadScript() {
  if (window.turnstile) return Promise.resolve()
  if (!scriptReady) scriptReady = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => { scriptReady = undefined; reject(new Error('Verification unavailable')) }
    document.head.appendChild(script)
  })
  return scriptReady
}
export function TurnstileCheck({ siteKey, version, onToken, onError }: {
  siteKey: string; version: number; onToken: (token: string) => void; onError: () => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const callbacks = useRef({ onToken, onError })
  callbacks.current = { onToken, onError }
  useEffect(() => {
    let canceled = false, widgetId: string | undefined
    callbacks.current.onToken('')
    loadScript().then(() => {
      if (canceled || !container.current || !window.turnstile) return
      widgetId = window.turnstile.render(container.current, {
        sitekey: siteKey, action: 'portfolio-chat', theme: 'auto', size: 'flexible',
        callback: (token: string) => callbacks.current.onToken(token),
        'expired-callback': () => callbacks.current.onToken(''),
        'error-callback': () => { callbacks.current.onToken(''); callbacks.current.onError() }
      })
    }).catch(() => { if (!canceled) callbacks.current.onError() })
    return () => { canceled = true; if (widgetId && window.turnstile) window.turnstile.remove(widgetId) }
  }, [siteKey, version])
  return <div ref={container} className="chat-verification" aria-label="Verify you are human" />
}
