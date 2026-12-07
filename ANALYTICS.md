# Portfolio analytics

The website sends a small, fixed event name to the existing Cloudflare Worker.
Daily aggregate counts are stored for 30 days in the existing ChatGuard Durable Object.
No additional paid analytics service is used. Existing Cloudflare free-tier limits still apply.

Counts include page views, case-study selections, LinkedIn/email/CV link clicks,
chat questions sent, and chat errors. Traffic sources are classified as direct,
LinkedIn, Google, other search, internal, or other; full referring URLs are not sent.
There are no analytics cookies, session IDs, fingerprints, or stored chat text in these counters.
Do Not Track and Global Privacy Control suppress event sending.
Hosting/security providers process requests under their own policies; chat logging is separate.

These are not unique visitors, completed downloads, or verified human activity.
Events are best-effort, can be blocked by browsers, and can be inflated by bots.
The endpoint validates a strict schema and caps accepted events at 60/minute and 2,000/day.
Origin checks are not authentication. Analytics never calls an LLM or spends chat quota.

## Private report

With the owner's Cloudflare CLI login, from `worker/`:

```sh
node manage-chat.mjs analytics
```

This uses the existing temporary admin-secret mechanism. Do not run it alongside another
admin/review helper, and never add an admin token to the public website.
The report uses UTC calendar days. There is no public analytics dashboard.

## SEO and publication

From `site/`, run `npm ci` and `npm run build`. The build prerenders readable HTML.
Publish the generated `deploy/` contents to the repository root along with source changes.
Retain old hashed assets so cached pages keep working. Do not commit `node_modules`.
Search Console verification/submission is a separate owner-account step; sitemap availability
does not guarantee indexing or rankings. The canonical site is https://www.luisalcina.com/.
