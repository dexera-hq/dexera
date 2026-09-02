# Dexera

Find what's trending across global financial markets. Dexera ranks market movements while making
the freshness and provenance of every figure clear.

## Local development

Requirements:

- Node.js 24
- pnpm 11

Install dependencies and create the local configuration:

```sh
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
cp apps/web/.env.example apps/web/.env.local
pnpm db:migrate:local
pnpm dev
```

By default, the web app runs at `http://localhost:5173` and the API at
`http://localhost:8787`. The example configuration uses Cloudflare's public Turnstile test keys;
replace the Resend placeholder only when testing email delivery.

For immediate local admin access, keep `pnpm dev` running and launch this command in another
terminal:

```sh
pnpm dev:login
```

It creates or refreshes a development-only administrator, opens a real Better Auth session, and
redirects the browser to the app. The session and local D1 database persist in `.wrangler/state`,
so subsequent restarts do not require another login while the session remains valid. This route is
only compiled into the local development Worker and is absent from production builds. Set
`API_PORT` when the local API does not use port 8787.

To test Google sign-in, create a Web application OAuth client, set `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` in `apps/api/.dev.vars`, and register this callback:

```text
http://localhost:8787/api/auth/callback/google
```

Use the actual API port if the local defaults are overridden.

## Validation

Run the full repository gate before opening a pull request:

```sh
pnpm check
```

Useful focused commands:

| Command          | Purpose                                        |
| ---------------- | ---------------------------------------------- |
| `pnpm test`      | Run unit and script tests                      |
| `pnpm typecheck` | Type-check all workspaces and end-to-end tests |
| `pnpm lint`      | Run Oxlint with warnings denied                |
| `pnpm format`    | Format the repository with Oxfmt               |
| `pnpm build`     | Build the Worker and Pages application         |

For the Chromium end-to-end suite:

```sh
pnpm exec playwright install chromium
pnpm test:e2e
```

Use `pnpm exec playwright install && pnpm test:e2e:all` for Chromium, Firefox, and WebKit. The
test runner uses isolated local D1, R2, Turnstile, and email-provider simulations; it does not
contact production services or apply remote migrations.

## Database migrations

Update the Drizzle schema, then generate and commit the SQL migration:

```sh
pnpm db:generate descriptive_migration_name
pnpm db:migrate:local
```

Use a lowercase `snake_case` name. Do not rename committed migration files or apply remote
migrations from a pull request. Production migrations must follow the expand/contract strategy in
the [recovery runbook](docs/production-recovery.md).

## Production deployment

GitHub Actions deploys successful `main` builds when the repository variable
`CLOUDFLARE_DEPLOY_ENABLED` is `true`. Configure the `production` GitHub environment with:

| Type      | Names                                                                                                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secrets   | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `BETTER_AUTH_SECRET`, `BOOTSTRAP_ADMIN_EMAILS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY` |
| Variables | `PRODUCTION_API_URL`, `PRODUCTION_WEB_ORIGIN`, `PRODUCTION_RESEND_FROM`, `PRODUCTION_TURNSTILE_SITE_KEY`, `PRODUCTION_WAITLIST_ENABLED`                                               |

Use same-site HTTPS custom subdomains for the API and web origins so secure credentialed cookies
work correctly. The Resend sender must use a verified domain, and Google OAuth must register the
exact `${PRODUCTION_API_URL}/api/auth/callback/google` callback.

CI runs dependency auditing, `pnpm check`, and the Chromium smoke suite. The deployment workflow
then validates configuration, provisions the required Cloudflare resources, applies committed D1
migrations, deploys the CI-validated Worker artifact and Pages build, and runs bounded production
smoke checks. Failed application releases roll back to the previous Worker and Pages versions; D1
migrations are never rolled back automatically.

## Operations and security

Production observability stays in Cloudflare Workers Logs. Custom records are structured and
allowlist-only, using correlation IDs and safe fields such as `event`, `service`, `requestId`,
`method`, `route`, `status`, `provider`, and `errorClass`. Never log request bodies, headers,
credentials, tokens, email addresses, stack traces, or raw error messages. Tracing and external log
exports remain disabled unless explicitly approved.

Use the response `x-request-id` to correlate failures in Cloudflare. Operational procedures are
documented in these runbooks:

- [Production recovery](docs/production-recovery.md)
- [Transactional email and DLQ recovery](docs/transactional-email.md)
- [Dependency security](docs/dependency-security.md)
- [Frontend quality, accessibility, and performance](docs/frontend-quality.md)
