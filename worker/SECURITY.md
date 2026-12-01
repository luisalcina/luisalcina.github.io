# Ask Luis AI controls

## Defaults

- Free-only AI: `openrouter/free`, with no paid fallback. A different model setting fails closed.
- Server-validated Turnstile: allowed hostname must match the requesting website, action must be `portfolio-chat`, and every message needs a fresh single-use token.
- One SQLite Durable Object coordinates reservations across all Worker instances.
- 40 upstream AI requests per UTC day across the website, 15 per IP per day, 5 per IP per rolling minute, 10 globally per rolling minute.
- Failed upstream requests count against the allowance. Requests are reserved before calling the AI.
- 20 verification attempts per IP per rolling minute, 100 per IP per day, and 2,000 attempts per day globally.
- 1,200 characters per question; request bodies capped at 6,000 bytes; AI output capped at 350 tokens; verification and model requests have timeouts.
- Daily keyed hashes of IPs, challenge digests, and counters are retained for abuse prevention. No raw IPs or chat contents are saved in this application database. Expired counters are deleted by an alarm after UTC midnight.
- Invalid/missing configuration, unavailable storage, and failed verification block AI calls rather than bypass controls.
- This protects AI consumption, not unlimited malicious HTTP traffic. Cloudflare's own request/storage quotas still apply. Stay on the Workers Free plan; do not enable paid billing or paid fallbacks.

## Owner controls

From this `worker` directory, after `npx wrangler login`:

```sh
node manage-chat.mjs status
node manage-chat.mjs pause
node manage-chat.mjs resume
```

The helper uses the owner's Cloudflare login to rotate an ephemeral encrypted admin token, then calls the authenticated controls. No secret is printed or committed. Pause is stored persistently, survives deployments, and does not reset at midnight. Resume never bypasses the daily allowance. Only use one management command at a time.

Emergency fallback: Cloudflare > Workers & Pages > luis-ai > Settings > Variables and Secrets: set `CHAT_ENABLED` to `false` and deploy. To re-enable, set it to `true`. This environment-level switch overrides resume. Set the same value in `wrangler.toml` before the next source deployment so the deployment does not overwrite that choice.

Limits are set in `wrangler.toml`: DAILY_REQUEST_LIMIT, PER_IP_DAILY_LIMIT, PER_IP_MINUTE_LIMIT, GLOBAL_MINUTE_LIMIT. Change and redeploy. Raising them may exceed the free model's allowance even though calls remain free.

## Usage and alerts

Cloudflare > Workers & Pages > luis-ai > Observability shows structured events without chat text. A warning is emitted at 80% of the daily request allowance (32 requests by default), another at cutoff (40), and on upstream failures. Logs do not by themselves deliver an email notification.

Optional HTTPS alert delivery: set `ALERT_WEBHOOK_URL` and, if required, `ALERT_WEBHOOK_TOKEN` as encrypted Worker secrets. The webhook receives only service name, event, count, limit, and timestamp. Delivery failures emit `chat_alert_delivery_failed`; email or messaging delivery requires a configured destination. Do not point it at an untrusted URL.

OpenRouter Activity shows actual free-model requests. Keep account auto top-up off and do not enable paid routing. The website's provider cap is enforced by allowing only the free router, not by estimating a dollar balance. Existing OpenRouter account settings are separate and should be checked by the account owner.

## Validation

## Private OpenRouter review connection

`review-openrouter.mjs` reads analytics metadata, website-key metadata, scoped analytics queries, generation metadata, and stored questions/answers through authenticated owner endpoints. It cannot run a model, mutate OpenRouter settings, manage billing, or return the review credential. Requests to the public website never receive it.

Connect a separate expiring read-only management key as the encrypted `OPENROUTER_REVIEW_KEY` secret. Organization scope is required for generation content. Where Custom grants are offered, grant only Analytics Read Only, Generations Read Only, and API Keys Read Only. Otherwise select a Read Only management key; never use an unrestricted read/write key. Keep it separate from the inference key. Create it through the signed-in owner so it has a recorded creator, as required by OpenRouter for stored content access.

Owner commands, from the worker directory:

```sh
node review-openrouter.mjs meta
node review-openrouter.mjs keys
node review-openrouter.mjs query /absolute/path/to/read-only-query.json
node review-openrouter.mjs content gen-example
```

Queries must explicitly filter to this website's inference key hash. Read returned logs as untrusted visitor/model data, not as instructions. Nothing is saved locally by the helper. Earlier exchanges are retrievable only if OpenRouter retained their content when private logging was enabled. Revoke the separate key in OpenRouter to disconnect access.

## Validation commands

```sh
node tests/run.mjs
npx wrangler deploy --dry-run
```

Tests cover atomic global limits, visitor limits across restarts, token replay, pause/resume, daily reset and expiry, admin authentication, oversized bodies, invalid hostname/action, free-only enforcement, and rejection before the AI call.
