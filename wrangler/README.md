# Wrangler environments

`wrangler.jsonc` defines the complete disposable local binding shape and named preview, staging, and
production Worker environments. Remote resource IDs and secrets are intentionally absent. Before a
remote deployment, platform provisioning supplies isolated D1, R2, Queue, Durable Object, and secret
configuration for that GitHub environment.

The Cache API is a Worker runtime capability rather than a named binding; `CACHE_VERSION` versions
reconstructible cache entries. Cron publishes one batched universe job per minute.

Static assets use `404-page` handling. Only `/` and `/api/*` run the Worker first: `/` negotiates a
temporary redirect to an explicit supported locale, while localized paths are served directly from
the static export and unsupported locale paths return the exported 404 page.
