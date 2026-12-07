type Event = 'page_view' | 'case_ai' | 'case_cc' | 'case_automation' | 'case_api' | 'linkedin_click' | 'email_click' | 'cv_click' | 'chat_question' | 'chat_error'
let pageRecorded = false
export function track(event: Event) {
  const endpoint = import.meta.env.VITE_LUIS_AI_ENDPOINT as string | undefined
  if (!endpoint || typeof window === 'undefined' || navigator.doNotTrack === '1' || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return
  if (event === 'page_view' && pageRecorded) return
  if (event === 'page_view') pageRecorded = true
  let source = 'direct'
  try {
    if (document.referrer) {
      const host = new URL(document.referrer).hostname
      source = host === location.hostname ? 'internal' : /(^|\.)linkedin\.com$/.test(host) ? 'linkedin' : /(^|\.)google\.[a-z.]+$/.test(host) ? 'google' : /(^|\.)(bing\.com|duckduckgo\.com)$/.test(host) ? 'search_other' : 'other'
    }
  } catch { source = 'other' }
  // No messages, full URLs, query strings, cookies, session IDs, or device fingerprints.
  void fetch(`${endpoint.replace(/\/$/, '')}/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, source: event === 'page_view' ? source : 'none' }),
    keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer'
  }).catch(() => {})
}
