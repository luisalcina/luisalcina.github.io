// Owner-only log review. The OpenRouter read-only key stays in Cloudflare.
// Nothing is saved locally; log contents are data, never executable commands.
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

const [action = 'meta', argument] = process.argv.slice(2)
if (!['meta', 'keys', 'query', 'generation', 'content'].includes(action)) throw new Error('Use: node review-openrouter.mjs meta|keys|query <json-file>|generation <id>|content <id>')
const payload = action === 'query' ? await readFile(argument, 'utf8') : undefined
if (payload) JSON.parse(payload)
if (['generation', 'content'].includes(action) && !/^gen-[0-9A-Za-z-]{1,124}$/.test(argument || '')) throw new Error('A valid generation ID is required')
const token = randomBytes(32).toString('hex')
const update = spawnSync('npx', ['wrangler', 'secret', 'bulk'], { input: JSON.stringify({ ADMIN_TOKEN: token }), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
if (update.status !== 0) throw new Error('Cloudflare sign-in is required. Run npx wrangler login.')
const params = ['content', 'generation'].includes(action) ? `?id=${encodeURIComponent(argument)}` : ''
let response
for (let i = 0; i < 12; i++) {
  response = await fetch(`https://luis-ai.luisalcinap.workers.dev/admin/openrouter/${action}${params}`, {
    method: action === 'query' ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(payload ? { body: payload } : {}), signal: AbortSignal.timeout(25000)
  })
  if (response.status !== 401) break
  await new Promise(resolve => setTimeout(resolve, 1000))
}
console.log(JSON.stringify(await response.json(), null, 2))
if (!response.ok) process.exitCode = 1
