import { boundedJson, digest, reply } from './security'

interface ReviewEnv { OPENROUTER_REVIEW_KEY?: string; OPENROUTER_API_KEY: string }

// Only called after owner authentication in index.ts. There is deliberately no
// generic URL proxy, inference route, or account-mutation route here.
export async function reviewLogs(request: Request, env: ReviewEnv) {
  if (!env.OPENROUTER_REVIEW_KEY) return reply({ error: 'Read-only OpenRouter log access has not been connected.' }, 503)
  const url = new URL(request.url)
  const action = url.pathname.replace('/admin/openrouter/', '')
  let path: string, method = 'GET', body: string | undefined
  if (action === 'meta' && request.method === 'GET') path = '/analytics/meta'
  else if (action === 'keys' && request.method === 'GET') path = '/keys'
  else if (action === 'query' && request.method === 'POST') {
    const query = await boundedJson(request, 20000)
    // Require review queries to name this website's exact inference key hash.
    // The owner constructs the query from OpenRouter's supported metadata.
    const siteKeyHash = await digest(env.OPENROUTER_API_KEY)
    if (!JSON.stringify(query).includes(siteKeyHash)) return reply({ error: 'Review queries must filter to the website API key.' }, 400)
    path = '/analytics/query'; method = 'POST'; body = JSON.stringify(query)
  } else if (['generation', 'content'].includes(action) && request.method === 'GET') {
    const id = url.searchParams.get('id') || ''
    if (!/^gen-[0-9A-Za-z-]{1,124}$/.test(id)) return reply({ error: 'A valid generation ID is required.' }, 400)
    path = `/generation${action === 'content' ? '/content' : ''}?id=${encodeURIComponent(id)}`
  } else return reply({ error: 'Read-only review route not found' }, 404)
  const response = await fetch(`https://openrouter.ai/api/v1${path}`, {
    method, headers: { Authorization: `Bearer ${env.OPENROUTER_REVIEW_KEY}`, 'Content-Type': 'application/json' },
    ...(body ? { body } : {}), signal: AbortSignal.timeout(20000)
  })
  if (!response.ok) return reply({ error: 'OpenRouter could not provide these logs.', providerStatus: response.status }, response.status >= 500 ? 502 : response.status)
  const data = await response.json() as any
  if (action === 'keys') {
    const hash = await digest(env.OPENROUTER_API_KEY)
    return reply({ data: (data.data || []).filter((key: any) => key.hash === hash).map((key: any) => ({ hash: key.hash, name: key.name, disabled: key.disabled })) })
  }
  if (action === 'content') {
    const content = data.data || {}
    // Public profile instructions and model reasoning aren't needed to review
    // visitor exchanges. Return only questions, answers and provider failures.
    return reply({ data: {
      messages: Array.isArray(content.input?.messages) ? content.input.messages.filter((message: any) => ['user', 'assistant'].includes(message.role)).map((message: any) => ({ role: message.role, content: message.content })) : [],
      answer: content.output?.completion ?? null,
      error: content.error ?? null
    } })
  }
  return reply(data)
}
