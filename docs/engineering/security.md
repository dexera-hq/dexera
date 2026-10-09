# Security and release boundaries

Owner: Dexera maintainers | Reviewed: 2026-10-08

The stack has email code sign in and server sessions ([ADR 0005](../decisions/0005-email-code-auth.md)).
It has no transaction, wallet, signing or strategy execution capability, and accounts carry no
entitlements.

## Implemented controls

- The Rust API Worker has no public route; only the web Worker's service binding reaches it.
- Codes, client IPs and session tokens are stored only as digests. Codes are single use,
  expire in ten minutes, allow five attempts and are rate limited per address and per client.
  The limits are checked in the same D1 statement that stores a code, so parallel requests
  cannot pass them together. IPv6 clients are limited per /64 network. A failed delivery still
  counts and still invalidates older codes.
- The session token lives only in an `__Host-` cookie: HttpOnly, Secure, SameSite=Lax, Path=/.
- State-changing auth routes require an `Origin` that matches the `Host` header.
- Request bodies are size-limited in Next (2 KiB) and the API (4 KiB) and strictly parsed.
- Logs carry event names and route patterns only. The local `log` mailer, which prints codes,
  is refused unless `DEXERA_ENVIRONMENT=local`.
- Secrets (`AUTH_SECRET`, `RESEND_API_KEY`, Cloudflare credentials) live in GitHub Actions
  repository secrets and Worker secrets, never in source or fixtures.

## Requirements carried from the product specification

- Enforce ownership and authorization on the server for every private resource.
- Keep model output, retrieved content and strategy code outside signing and risk enforcement.
- Bound execution permissions by wallet, market, amount, loss, expiry and revocation.
- Reconcile uncertain submissions before retrying. A network timeout does not prove no order exists.
- Isolate untrusted code with measured CPU/memory/time and network/filesystem restrictions.
- Keep publication, subscription entitlement and execution permission as distinct states.
- Apply private-context minimization and explicit provider data policies to AI use.
- Preserve source, dataset and calculation versions; do not fabricate live data on failure.

These requirements are recorded for future implementation; they are not guarantees provided by
the current stack. Their design and acceptance tests belong in later plans.

## Before enabling real funds

Notion requires reviewed signing/permissions, code isolation, tested caps/stop/reconciliation,
privacy and venue/legal feasibility. Production releases require explicit approval, a rollback
target and post-deployment evidence. CI/preview environments must never gain real signing access.
The current deploy workflow ships the landing page and sign in only.

## Repository hygiene

Commit environment examples only. Avoid logging bodies, raw URLs, secrets, wallets, private trade
details or prompts. Review new dependency licenses and registry source before installation.
Pinned versions and lockfiles support reproducibility; they do not prove dependency safety.
Keep GitHub permissions minimal; the deploy job reads repository contents only. Add
provider-specific secret scanning and supply-chain policy as integrations grow.
