// Owner-only local control. Uses the owner's Cloudflare login, never a token in
// the public website. An ephemeral admin credential is encrypted in Cloudflare
// for each invocation, used once here, and never written to disk or printed.
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
const action = process.argv[2] || 'status'
if (!['status', 'pause', 'resume', 'analytics'].includes(action)) throw new Error('Use: node manage-chat.mjs status|pause|resume|analytics')
const token = randomBytes(32).toString('hex')
const result = spawnSync('npx', ['wrangler', 'secret', 'bulk'], { input: JSON.stringify({ ADMIN_TOKEN: token }), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
if (result.status !== 0) { console.error('Cloudflare authentication failed. Run npx wrangler login, then retry.'); process.exit(1) }
const readOnly = ['status', 'analytics'].includes(action)
const endpoint = readOnly ? action : 'pause'
const options = {
  method: readOnly ? 'GET' : 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  ...(!readOnly ? { body: JSON.stringify({ paused: action === 'pause' }) } : {}), signal: AbortSignal.timeout(15000)
}
// Secret updates can reach Cloudflare locations at slightly different times.
let response
for (let i = 0; i < 60; i++) {
  response = await fetch(`https://luis-ai.luisalcinap.workers.dev/admin/${endpoint}`, options)
  if (![401, 403].includes(response.status)) break
  await new Promise(resolve => setTimeout(resolve, 1000))
}
console.log(JSON.stringify(await response.json(), null, 2))
if (!response.ok) process.exitCode = 1
