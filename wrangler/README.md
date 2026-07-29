# Wrangler environments

`wrangler.jsonc` defines the complete disposable local binding shape and named preview, staging, and
production Worker environments. Remote resource IDs and secrets are intentionally absent. Before a
remote deployment, platform provisioning supplies isolated D1, R2, Queue, Durable Object, and secret
configuration for that GitHub environment.

The Cache API is a Worker runtime capability rather than a named binding; `CACHE_VERSION` versions
reconstructible cache entries. Cron publishes one batched universe job per minute.
