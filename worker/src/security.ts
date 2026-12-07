import { validEvent, type DailyAnalytics } from './analytics'
// This object has one stable ID for the whole website. Transactions make limits
// shared across Worker instances and reserve capacity before any paid API call.
type Store = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  list<T>(options: { prefix: string }): Promise<Map<string, T>>
  delete(keys: string[]): Promise<number>
  transaction<T>(callback: (store: Store) => Promise<T>): Promise<T>
  setAlarm(time: number): Promise<void>
}
type State = { storage: Store }
export interface SecurityEnv {
  CHAT_GUARD: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } }
  CHAT_ENABLED?: string
  DAILY_REQUEST_LIMIT?: string
  PER_IP_DAILY_LIMIT?: string
  PER_IP_MINUTE_LIMIT?: string
  GLOBAL_MINUTE_LIMIT?: string
  IP_HASH_SECRET: string
  ADMIN_TOKEN?: string
  TURNSTILE_SECRET_KEY: string
  TURNSTILE_SITE_KEY: string
  ALERT_WEBHOOK_URL?: string
  ALERT_WEBHOOK_TOKEN?: string
}
type Counter = { day: string; calls: number; attempts: number; recent: number[] }
const fresh = (day: string): Counter => ({ day, calls: 0, attempts: 0, recent: [] })
export const limit = (value: string | undefined, fallback: number, max: number) => {
  if (!value) return fallback
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : fallback
}
export const settings = (env: SecurityEnv) => ({
  daily: limit(env.DAILY_REQUEST_LIMIT, 40, 10000),
  ipDaily: limit(env.PER_IP_DAILY_LIMIT, 15, 1000),
  ipMinute: limit(env.PER_IP_MINUTE_LIMIT, 5, 60),
  globalMinute: limit(env.GLOBAL_MINUTE_LIMIT, 10, 300)
})
export const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
})
export async function digest(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}
export async function visitorKey(ip: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${new Date().toISOString().slice(0, 10)}:${ip}`))
  return Array.from(new Uint8Array(signed), b => b.toString(16).padStart(2, '0')).join('')
}
export function guard(env: SecurityEnv, path: string, data: unknown = {}) {
  return env.CHAT_GUARD.get(env.CHAT_GUARD.idFromName('portfolio-chat-v1')).fetch(new Request(`https://guard${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  }))
}
export async function verifyAdmin(request: Request, expected?: string) {
  if (!expected || expected.length < 32) return false
  const actual = request.headers.get('Authorization') || ''
  const a = await digest(actual), b = await digest(`Bearer ${expected}`)
  let mismatch = 0
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return mismatch === 0
}
export async function boundedJson(request: Request, maximum = 6000): Promise<Record<string, unknown>> {
  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) throw new Error('content-type')
  if (Number(request.headers.get('Content-Length')) > maximum || !request.body) throw new Error('size')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []; let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maximum) { await reader.cancel(); throw new Error('size') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(length); let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  const parsed = JSON.parse(new TextDecoder().decode(bytes))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('json')
  return parsed
}

export class ChatGuard {
  constructor(private ctx: State, private env: SecurityEnv) {}

  async fetch(request: Request) {
    const path = new URL(request.url).pathname
    const data = await request.json() as { ip?: string; token?: string; paused?: boolean }
    if (path === '/pause') {
      if (typeof data.paused !== 'boolean') return reply({ error: 'paused must be boolean' }, 400)
      await this.ctx.storage.put('paused', data.paused)
      console.warn(JSON.stringify({ event: 'chat_pause_changed', paused: data.paused }))
      return reply({ paused: data.paused })
    }
    if (path === '/analytics') {
      const today = new Date().toISOString().slice(0, 10)
      const cutoff = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)
      const rows = await this.ctx.storage.list<DailyAnalytics>({ prefix: 'analytics:' })
      return reply({ timezone: 'UTC', retentionDays: 30, note: 'Aggregate event counts, not unique people. Automated traffic and repeat actions may be included. CV counts measure link clicks, not completed downloads.', days: [...rows.values()].filter(row => row.day >= cutoff && row.day <= today).map(({ day, events, sources }) => ({ day, events, sources })) })
    }
    if (path === '/event') {
      if (!validEvent(data as Record<string, unknown>)) return reply({ error: 'Invalid event' }, 400)
      const item = data as unknown as { event: string; source: string }
      const now = Date.now(), day = new Date(now).toISOString().slice(0, 10), minute = Math.floor(now / 60000)
      const accepted = await this.ctx.storage.transaction(async store => {
        const key = `analytics:${day}`
        const row = await store.get<DailyAnalytics>(key) || { day, total: 0, minute, minuteCount: 0, events: {}, sources: {} }
        if (row.minute !== minute) { row.minute = minute; row.minuteCount = 0 }
        // Fixed key space and hard write caps; telemetry cannot spend AI quota.
        if (row.total >= 2000 || row.minuteCount >= 60) return false
        row.total++; row.minuteCount++
        row.events[item.event] = (row.events[item.event] || 0) + 1
        if (item.event === 'page_view') row.sources[item.source] = (row.sources[item.source] || 0) + 1
        await store.put(key, row)
        return true
      })
      await this.ctx.storage.setAlarm(Date.parse(`${day}T00:00:00Z`) + 86400000 + 1000)
      return reply({ accepted }, accepted ? 200 : 429)
    }
    if (!['/status', '/attempt', '/reserve'].includes(path)) return reply({ error: 'Not found' }, 404)
    const now = Date.now(), day = new Date(now).toISOString().slice(0, 10), caps = settings(this.env)
    const result = await this.ctx.storage.transaction(async store => {
      const paused = await store.get<boolean>('paused') || this.env.CHAT_ENABLED !== 'true'
      let global = await store.get<Counter>('global') || fresh(day)
      if (global.day !== day) global = fresh(day)
      if (path === '/status') return { status: 200, body: { paused, day, requestsReserved: global.calls, attempts: global.attempts, limits: caps, alertsConfigured: Boolean(this.env.ALERT_WEBHOOK_URL) } }
      if (paused) return { status: 503, body: { error: 'Chat is paused. Please connect with Luis on LinkedIn.' } }
      if (global.calls >= caps.daily) return { status: 429, body: { error: 'Today’s chat allowance has been reached. Please connect with Luis on LinkedIn.', retryAfter: Math.ceil((Date.parse(`${day}T00:00:00Z`) + 86400000 - now) / 1000) } }
      if (!data.ip || !/^[a-f0-9]{64}$/.test(data.ip)) return { status: 400, body: { error: 'Invalid request' } }
      const key = `ip:${day}:${data.ip}`
      const ip = await store.get<Counter>(key) || fresh(day)
      ip.recent = ip.recent.filter(t => t > now - 60000)
      global.recent = global.recent.filter(t => t > now - 60000)
      if (path === '/attempt') {
        // Count failed challenges too, without allocating new keys after the
        // daily attempt cap. Only keyed hashes are stored, never raw IPs.
        if (global.attempts >= 2000 || ip.attempts >= 100 || ip.recent.length >= 20) return { status: 429, body: { error: 'Too many attempts. Please try again later.', retryAfter: 60 } }
        ip.attempts++; ip.recent.push(now); global.attempts++
        await store.put(key, ip); await store.put('global', global)
        return { status: 200, body: { allowed: true } }
      }
      if (ip.calls >= caps.ipDaily) return { status: 429, body: { error: 'Your daily chat allowance has been reached. Please connect with Luis on LinkedIn.', retryAfter: 3600 } }
      const callKey = `calls:${day}:${data.ip}`
      const recentCalls = (await store.get<number[]>(callKey) || []).filter(t => t > now - 60000)
      if (recentCalls.length >= caps.ipMinute || global.recent.length >= caps.globalMinute) return { status: 429, body: { error: 'Chat is busy. Please wait a minute and try again.', retryAfter: 60 } }
      if (!data.token || !/^[a-f0-9]{64}$/.test(data.token)) return { status: 400, body: { error: 'Invalid verification' } }
      // Token identity does not reset at midnight: a still-valid challenge
      // cannot be spent again by racing the UTC daily counter rollover.
      const tokenKey = `token:${data.token}`
      if (await store.get<number>(tokenKey)) return { status: 403, body: { error: 'Please complete a new verification.' } }
      await store.put(tokenKey, now)
      recentCalls.push(now); ip.calls++; global.calls++; global.recent.push(now)
      await store.put(callKey, recentCalls); await store.put(key, ip); await store.put('global', global)
      const alert = global.calls === caps.daily ? 'daily_cutoff' : global.calls === Math.ceil(caps.daily * .8) ? 'daily_usage_80_percent' : undefined
      return { status: 200, body: { allowed: true }, alert, used: global.calls }
    })
    // Cleanup tomorrow's expired counters even if the site receives no traffic.
    await this.ctx.storage.setAlarm(Date.parse(`${day}T00:00:00Z`) + 86400000 + 1000)
    if ('alert' in result && result.alert) await this.notify(result.alert, result.used as number, caps.daily)
    return reply(result.body, result.status)
  }

  async notify(event: string, used: number, dailyLimit: number) {
    const body = { event, service: 'Ask Luis AI', used, dailyLimit, timestamp: new Date().toISOString() }
    console.warn(JSON.stringify(body))
    if (!this.env.ALERT_WEBHOOK_URL) return
    try {
      if (!this.env.ALERT_WEBHOOK_URL.startsWith('https://')) throw new Error('HTTPS required')
      const response = await fetch(this.env.ALERT_WEBHOOK_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(this.env.ALERT_WEBHOOK_TOKEN ? { Authorization: `Bearer ${this.env.ALERT_WEBHOOK_TOKEN}` } : {}) },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
      })
      if (!response.ok) throw new Error('Delivery rejected')
    } catch { console.error(JSON.stringify({ event: 'chat_alert_delivery_failed' })) }
  }

  async alarm() {
    await this.ctx.storage.transaction(async store => {
      const today = new Date().toISOString().slice(0, 10)
      const cutoff = new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10)
      const analytics = await store.list({ prefix: 'analytics:' })
      const oldAnalytics = [...analytics.keys()].filter(key => key.slice(10) < cutoff)
      if (oldAnalytics.length) await store.delete(oldAnalytics)
      for (const prefix of ['ip:', 'calls:']) {
        const entries = await store.list({ prefix })
        const expired = [...entries.keys()].filter(key => key.slice(prefix.length, prefix.length + 10) < today)
        for (let i = 0; i < expired.length; i += 100) await store.delete(expired.slice(i, i + 100))
      }
      const tokens = await store.list<number>({ prefix: 'token:' })
      const expiredTokens = [...tokens].filter(([, timestamp]) => timestamp < Date.now() - 600000).map(([key]) => key)
      for (let i = 0; i < expiredTokens.length; i += 100) await store.delete(expiredTokens.slice(i, i + 100))
    })
    // Keep retention effective even if the site receives no more events.
    if ((await this.ctx.storage.list({ prefix: 'analytics:' })).size) {
      const today = new Date().toISOString().slice(0, 10)
      await this.ctx.storage.setAlarm(Date.parse(`${today}T00:00:00Z`) + 86400000 + 1000)
    }
  }
}
