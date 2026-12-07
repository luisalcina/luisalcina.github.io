import assert from 'node:assert/strict'
import test from 'node:test'
import { ChatGuard, boundedJson, digest, verifyAdmin, visitorKey } from '../src/security'
import worker from '../src/index'
import { reviewLogs } from '../src/review'

// Serialize transactions just as the Durable Object storage API does.
class MemoryStore {
  values = new Map<string, unknown>()
  pending = Promise.resolve()
  async get<T>(key: string) { return structuredClone(this.values.get(key)) as T | undefined }
  async put(key: string, value: unknown) { this.values.set(key, structuredClone(value)) }
  async delete(keys: string[]) { keys.forEach(key => this.values.delete(key)); return keys.length }
  async list<T>({ prefix }: { prefix: string }) { return new Map([...this.values].filter(([key]) => key.startsWith(prefix))) as Map<string, T> }
  async setAlarm(_time: number) {}
  async transaction<T>(callback: (store: MemoryStore) => Promise<T>): Promise<T> {
    const current = this.pending
    let release!: () => void
    this.pending = new Promise<void>(resolve => { release = resolve })
    await current
    try { return await callback(this) } finally { release() }
  }
}
function fixture(overrides = {}) {
  const store = new MemoryStore()
  const env: any = { CHAT_ENABLED: 'true', DAILY_REQUEST_LIMIT: '4', PER_IP_DAILY_LIMIT: '3', PER_IP_MINUTE_LIMIT: '3', GLOBAL_MINUTE_LIMIT: '100', IP_HASH_SECRET: 'test-only-hash-secret', TURNSTILE_SITE_KEY: '0xREAL', TURNSTILE_SECRET_KEY: 'test-only-secret', OPENROUTER_API_KEY: 'test-only-key', OPENROUTER_MODEL: 'openrouter/free', ALLOWED_ORIGINS: 'https://www.luisalcina.com', ...overrides }
  const guard = new ChatGuard({ storage: store }, env)
  env.CHAT_GUARD = { idFromName: () => 'one-global-id', get: () => ({ fetch: (request: Request) => guard.fetch(request) }) }
  const call = async (path: string, body = {}) => guard.fetch(new Request(`https://guard${path}`, { method: 'POST', body: JSON.stringify(body) }))
  return { store, env, guard, call }
}
const ip = 'a'.repeat(64)
test('analytics stores only bounded aggregate counts and never spends AI quota', async () => {
  const { call, store } = fixture()
  assert.equal((await call('/event', { event: 'page_view', source: 'linkedin' })).status, 200)
  assert.equal((await call('/event', { event: 'cv_click', source: 'none' })).status, 200)
  assert.equal((await call('/event', { event: 'page_view', source: 'linkedin', message: 'private text' })).status, 400)
  assert.equal((await call('/event', { event: '__proto__', source: 'none' })).status, 400)
  const report = await (await call('/analytics')).json()
  assert.equal(report.days[0].events.page_view, 1)
  assert.equal(report.days[0].sources.linkedin, 1)
  assert.equal((await (await call('/status')).json()).requestsReserved, 0)
  assert.ok(!JSON.stringify([...store.values]).includes('private text'))
  for (let n = 0; n < 58; n++) await call('/event', { event: 'cv_click', source: 'none' })
  assert.equal((await call('/event', { event: 'cv_click', source: 'none' })).status, 429)
})
test('analytics report is private and ingestion requires approved origin', async () => {
  const { env } = fixture({ ADMIN_TOKEN: 'test-admin' })
  assert.equal((await worker.fetch(new Request('https://worker/admin/analytics'), env)).status, 401)
  assert.equal((await worker.fetch(new Request('https://worker/events', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'page_view', source: 'direct' }) }), env)).status, 403)
})
test('analytics removes counts outside the 30-day window', async () => {
  const { store, guard } = fixture()
  await store.put('analytics:2020-01-01', { day: '2020-01-01', events: {}, sources: {} })
  await guard.alarm()
  assert.equal(await store.get('analytics:2020-01-01'), undefined)
})
test('log review fails closed without a separate key and rejects mutation paths', async () => {
  assert.equal((await reviewLogs(new Request('https://worker/admin/openrouter/meta'), { OPENROUTER_API_KEY: 'site-key' })).status, 503)
  assert.equal((await reviewLogs(new Request('https://worker/admin/openrouter/delete', { method: 'POST' }), { OPENROUTER_API_KEY: 'site-key', OPENROUTER_REVIEW_KEY: 'read-only-test' })).status, 404)
})
test('review content omits system instructions and uses only the generation read endpoint', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), 'https://openrouter.ai/api/v1/generation/content?id=gen-test-123')
    assert.equal(options?.method, 'GET')
    return new Response(JSON.stringify({ data: { input: { messages: [{ role: 'system', content: 'portfolio instructions' }, { role: 'user', content: 'What does Luis do?' }] }, output: { completion: 'Technical delivery.', reasoning: 'Not needed for review' } } }))
  }
  try {
    const result = await reviewLogs(new Request('https://worker/admin/openrouter/content?id=gen-test-123'), { OPENROUTER_API_KEY: 'site-key', OPENROUTER_REVIEW_KEY: 'read-only-test' })
    const data = await result.json()
    assert.deepEqual(data.data.messages, [{ role: 'user', content: 'What does Luis do?' }])
    assert.equal(data.data.answer, 'Technical delivery.')
    assert.ok(!JSON.stringify(data).includes('portfolio instructions'))
    assert.ok(!JSON.stringify(data).includes('Not needed for review'))
  } finally { globalThis.fetch = original }
})
test('parallel reservations across distinct visitors cannot exceed the global daily cap', async () => {
  const { call } = fixture()
  const responses = await Promise.all(Array.from({ length: 25 }, (_, i) => call('/reserve', { ip: i.toString(16).padStart(64, '0'), token: (i + 50).toString(16).padStart(64, '0') })))
  assert.equal(responses.filter(r => r.ok).length, 4)
  assert.equal(responses.filter(r => r.status === 429).length, 21)
})
test('replayed verification tokens reserve only once, even concurrently', async () => {
  const { call } = fixture()
  const responses = await Promise.all([call('/reserve', { ip, token: 'b'.repeat(64) }), call('/reserve', { ip, token: 'b'.repeat(64) })])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 403])
})
test('per-IP minute and day limits apply and persist across object restarts', async () => {
  const f = fixture({ DAILY_REQUEST_LIMIT: '40', PER_IP_DAILY_LIMIT: '2', PER_IP_MINUTE_LIMIT: '1' })
  assert.equal((await f.call('/reserve', { ip, token: 'b'.repeat(64) })).status, 200)
  assert.equal((await f.call('/reserve', { ip, token: 'c'.repeat(64) })).status, 429)
  const reloaded = new ChatGuard({ storage: f.store }, f.env)
  const req = () => new Request('https://guard/reserve', { method: 'POST', body: JSON.stringify({ ip, token: 'd'.repeat(64) }) })
  assert.equal((await reloaded.fetch(req())).status, 429)
  const day = new Date().toISOString().slice(0, 10)
  await f.store.put(`calls:${day}:${ip}`, [])
  assert.equal((await reloaded.fetch(req())).status, 200)
  assert.equal((await f.call('/reserve', { ip, token: 'e'.repeat(64) })).status, 429)
})
test('failed challenge attempts are limited before reserving any AI calls', async () => {
  const f = fixture()
  for (let i = 0; i < 20; i++) assert.equal((await f.call('/attempt', { ip })).status, 200)
  assert.equal((await f.call('/attempt', { ip })).status, 429)
  assert.equal((await (await f.call('/status')).json()).requestsReserved, 0)
})
test('pause survives restart; expired counters are deleted without clearing today or pause', async () => {
  const f = fixture()
  await f.call('/pause', { paused: true })
  await f.store.put('ip:2000-01-01:old', {})
  const today = new Date().toISOString().slice(0, 10)
  await f.store.put('token:current', Date.now())
  const reloaded = new ChatGuard({ storage: f.store }, f.env)
  await reloaded.alarm()
  assert.equal(await f.store.get('ip:2000-01-01:old'), undefined)
  assert.equal(typeof await f.store.get('token:current'), 'number')
  assert.equal((await f.call('/reserve', { ip, token: 'b'.repeat(64) })).status, 503)
})
test('daily rollover resets count; environment pause overrides saved enabled state', async () => {
  const f = fixture()
  await f.store.put('global', { day: '2000-01-01', calls: 999, attempts: 999, recent: [] })
  assert.equal((await f.call('/reserve', { ip, token: 'b'.repeat(64) })).status, 200)
  f.env.CHAT_ENABLED = 'false'
  assert.equal((await f.call('/attempt', { ip })).status, 503)
})
test('HMAC identities and admin authorization do not use public raw IP identifiers', async () => {
  assert.notEqual(await visitorKey('127.0.0.1', 'one-secret'), await visitorKey('127.0.0.1', 'another-secret'))
  const token = 't'.repeat(32)
  assert.equal(await verifyAdmin(new Request('https://test'), token), false)
  assert.equal(await verifyAdmin(new Request('https://test', { headers: { Authorization: `Bearer ${token}` } }), token), true)
  assert.equal((await digest('challenge')).length, 64)
})
test('oversized bodies are rejected, including without Content-Length', async () => {
  await assert.rejects(() => boundedJson(new Request('https://test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'x'.repeat(7000) }) })))
})
test('missing/invalid challenge, wrong hostname/action, paid model, bad origin and unauthorized admin never call AI', async () => {
  const original = globalThis.fetch
  let aiCalls = 0
  let verification: any = { success: false }
  globalThis.fetch = async (input) => {
    if (String(input).includes('siteverify')) return new Response(JSON.stringify(verification))
    aiCalls++; throw new Error('AI must not be called')
  }
  const f = fixture()
  const request = (body: unknown, origin = 'https://www.luisalcina.com') => new Request('https://worker/', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '127.0.0.1' }, body: JSON.stringify(body) })
  try {
    assert.equal((await worker.fetch(request({ message: 'hello' }), f.env)).status, 403)
    assert.equal((await worker.fetch(request({ message: 'hello', turnstileToken: 'fake' }), f.env)).status, 403)
    verification = { success: true, hostname: 'attacker.example', action: 'portfolio-chat' }
    assert.equal((await worker.fetch(request({ message: 'hello', turnstileToken: 'fake' }), f.env)).status, 403)
    verification = { success: true, hostname: 'www.luisalcina.com', action: 'wrong' }
    assert.equal((await worker.fetch(request({ message: 'hello', turnstileToken: 'fake' }), f.env)).status, 403)
    f.env.OPENROUTER_MODEL = 'paid-model'
    assert.equal((await worker.fetch(request({ message: 'hello', turnstileToken: 'fake' }), f.env)).status, 503)
    assert.equal((await worker.fetch(request({}, 'https://attacker.example'), f.env)).status, 403)
    assert.equal((await worker.fetch(new Request('https://worker/admin/pause', { method: 'POST' }), f.env)).status, 401)
    assert.equal(aiCalls, 0)
  } finally { globalThis.fetch = original }
})
test('verified request reserves once, always uses free routing and adds LinkedIn', async () => {
  const original = globalThis.fetch
  let aiCalls = 0
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('siteverify')) return new Response(JSON.stringify({ success: true, hostname: 'www.luisalcina.com', action: 'portfolio-chat' }))
    aiCalls++
    const body = JSON.parse(String(init?.body))
    assert.equal(body.model, 'openrouter/free')
    assert.equal(body.max_tokens, 1000)
    assert.equal(body.reasoning.enabled, false)
    assert.match(body.messages[0].content, /DGA is shorthand/)
    assert.match(body.messages[0].content, /answer about Luis in the third person/)
    assert.match(body.messages[0].content, /Nextiva is Luis's only confirmed current employer/)
    assert.match(body.messages[0].content, /all DGA and Alpha Drive AI roles are FORMER employment/)
    assert.match(body.messages[0].content, /politely correct false premises instead of agreeing/)
    assert.match(body.messages[0].content, /So Luis works in 2 places/)
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Luis delivers enterprise AI.' } }] }))
  }
  try {
    const f = fixture()
    const request = () => new Request('https://worker/', { method: 'POST', headers: { Origin: 'https://www.luisalcina.com', 'Content-Type': 'application/json', 'CF-Connecting-IP': '127.0.0.1' }, body: JSON.stringify({ message: 'What does Luis do?', turnstileToken: 'verified-once' }) })
    const response = await worker.fetch(request(), f.env)
    assert.equal(response.status, 200)
    assert.match((await response.json()).answer, /linkedin\.com/)
    assert.equal((await worker.fetch(request(), f.env)).status, 403)
    assert.equal(aiCalls, 1)
  } finally { globalThis.fetch = original }
})
