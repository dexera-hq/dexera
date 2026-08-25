# Dexera

Cloudflare-native pnpm/Turborepo with:

- `apps/web`: React and Vite on Cloudflare Pages.
- `apps/api`: Hono on Cloudflare Workers, with D1 and Queues bindings.
- `packages/db`: Drizzle schema and migrations.

## Development

Use Node.js 24 and pnpm 11:

```sh
pnpm install
pnpm dev
pnpm check
```

Conductor automatically installs dependencies and assigns isolated ports. The interface uses shadcn components from the configured registry and Motion for animations and transitions.

Package commands generate their own ignored prerequisites through Turbo, so they also work directly
after a clean checkout:

```sh
pnpm --filter @dexera/api build
pnpm --filter @dexera/api test
pnpm --filter @dexera/api typecheck
pnpm --filter @dexera/web build
pnpm --filter @dexera/web test
pnpm --filter @dexera/web typecheck
```

Copy the local examples before starting the apps:

```sh
cp apps/api/.dev.vars.example apps/api/.dev.vars
cp apps/web/.env.example apps/web/.env.local
pnpm db:migrate:local
pnpm dev
```

The examples use Cloudflare's public Turnstile test keys. Replace the Resend placeholder only when testing email delivery. `.dev.vars` stays untracked and is copied into newly created Conductor workspaces through `.worktreeinclude`.

In local browser development, open the TanStack Query Devtools with the TanStack logo in the lower-right corner. The panel starts closed and shows active queries, mutations, freshness, retries, invalidations, and garbage-collection timing. Query cache data remains in memory: Devtools stores only panel preferences such as its open state, dimensions, filters, and theme in local storage, not session or admin response payloads.

### End-to-end tests

Install Chromium once, then run the browser smoke suite:

```sh
pnpm exec playwright install chromium
pnpm test:e2e
```

The command builds the Pages application, resets `.wrangler/e2e`, applies the committed D1 migrations to that local state, and starts a local Resend stub, API Worker, and Pages server. It always uses a local D1 simulation and never applies remote migrations. Cloudflare's public always-pass Turnstile keys are supplied automatically, so no personal provider credentials or real email accounts are contacted.

To run the same journeys in Chromium, Firefox, and WebKit, install all browsers and use the broader local command:

```sh
pnpm exec playwright install
pnpm test:e2e:all
```

The isolated defaults are API port `8788`, Pages port `4173`, and provider-stub port `8790`. Override them when another workspace is using those ports:

```sh
E2E_API_PORT=9788 E2E_WEB_PORT=5174 E2E_PROVIDER_PORT=9790 pnpm test:e2e
```

Coverage, automated accessibility, production asset budgets, manual accessibility review, and
Cloudflare Core Web Vitals operations are documented in
[the frontend quality runbook](docs/frontend-quality.md).

Generate schema migrations with a descriptive lowercase `snake_case` name:

```sh
pnpm db:generate add_locale_columns
```

Drizzle prefixes the name with a timestamp. Migration filenames already present on `main` must not be renamed because D1 records applied migrations by filename.

### Localization

Dexera supports English and French through type-safe Paraglide catalogs in `packages/localization/messages`. Public URLs are locale-prefixed (`/en` and `/fr`); English is the fallback for existing accounts and unsupported browser languages. Account and invitation locales control transactional email copy, while the interface intentionally does not expose a language switcher.

The web build compiles both the Vite application and the localized Pages Functions bundle. The localized landing page is server-rendered on Pages and reads the live waitlist flag from the `dexera-api` Worker through a Cloudflare service binding.

### Google OAuth

Create a Google OAuth client with the **Web application** type, then set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `apps/api/.dev.vars`. Register this local callback URL in Google Cloud, following the [Better Auth Google setup](https://better-auth.com/docs/authentication/google):

```text
http://localhost:<API_PORT>/api/auth/callback/google
```

For the default `pnpm dev` ports, `API_PORT` is `8787`. Conductor assigns each workspace its own ports and starts the API on `CONDUCTOR_PORT + 1`, so register the exact callback URL for every workspace used to test Google authentication. The existing `.worktreeinclude` copies `apps/api/.dev.vars` into new local workspaces; no Conductor settings change is required.

Google registration follows the same Dexera access rules as password registration. While the waitlist is enabled, the Google email must match a valid invitation or a configured bootstrap administrator.

## Deployment

The repository needs `CLOUDFLARE_DEPLOY_ENABLED=true` as a repository variable. The `production` GitHub environment needs:

- Secrets: `CLOUDFLARE_ACCOUNT_ID` (32 lowercase hexadecimal characters), `CLOUDFLARE_API_TOKEN` (at least 20 characters), `BETTER_AUTH_SECRET` (at least 32 random characters), a comma-separated list of valid `BOOTSTRAP_ADMIN_EMAILS`, a provider-formatted `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (at least 16 characters), an `re_`-prefixed `RESEND_API_KEY` (at least 8 characters), and `TURNSTILE_SECRET_KEY` (at least 20 characters).
- Variables: the exact reviewed `PRODUCTION_API_URL` and `PRODUCTION_WEB_ORIGIN`, a valid bare or named `PRODUCTION_RESEND_FROM`, `PRODUCTION_TURNSTILE_SITE_KEY` (at least 20 URL-safe characters), and `PRODUCTION_WAITLIST_ENABLED` (`true` or `false`).

Use same-site HTTPS custom subdomains for `PRODUCTION_API_URL` and `PRODUCTION_WEB_ORIGIN` so credentialed secure cookies work as intended. The Resend sender must be on a verified domain.

Register `${PRODUCTION_API_URL}/api/auth/callback/google` as the production Google OAuth callback URL. Google requires an exact match, including the scheme, host, and path.

On `main`, CI runs the dependency vulnerability gate, filtered workspace command matrix, full repository check, and Chromium smoke suite in parallel. Deployment starts only after they succeed, reuses the exact validated Worker artifact, validates production configuration, creates or reuses `dexera-db`, `dexera-email`, `dexera-email-dlq`, and `dexera-web`, records a pre-migration D1 bookmark, applies migrations, and deploys the Worker and Pages app. Bounded production smoke checks must pass after each application deployment. Failed application releases automatically restore the prior Pages and Worker versions but never restore D1. Pull requests only run checks and cannot access the production environment or apply remote migrations. To change the waitlist state, update `PRODUCTION_WAITLIST_ENABLED` and dispatch the deployment workflow; the dispatch fails closed unless the current main commit has a successful CI run and retained Worker artifact. The frontend never overrides this Worker flag. See the [dependency security policy](docs/dependency-security.md) for automated updates, audit exceptions, and merge governance, and the [production recovery runbook](docs/production-recovery.md) for rollback, expand/contract migrations, and deliberate D1 Time Travel.

## Production observability

The `dexera-api` Worker persists invocation logs and structured failure records in Cloudflare Workers Logs with 100% head sampling. Traces and external log exports are disabled. The logging helper emits only these searchable fields when applicable: `event`, `service`, `requestId`, `method`, `route`, `status`, `provider`, and `errorClass`. Better Auth provider failures pass through an allowlisted fixed-class adapter so library details cannot bypass this convention or turn expected access-policy redirects into failure records. Do not add error messages, stack traces, request URLs, headers, bodies, email addresses, cookies, authorization values, invitation/reset tokens, or Turnstile tokens to custom records. Because invocation logs include request metadata, keep personal data and secrets out of URLs; use validated request bodies, and name token-bearing headers with a `token` suffix so Cloudflare redacts their values.

To investigate a production failure:

1. Copy `x-request-id` from the API or localized SSR response.
2. Open **Workers & Pages > dexera-api > Observability** and filter the last three days by `requestId`. Filters for `event`, `provider`, `status`, and `errorClass` help narrow the failure without exposing payload data.
3. For a Pages SSR failure, start a live stream before reproducing it:

   ```sh
   pnpm --filter @dexera/web exec wrangler pages deployment tail --project-name dexera-web --environment production --format json
   ```

4. For an immediate API reproduction, use the Worker live stream:

   ```sh
   pnpm --filter @dexera/api exec wrangler tail dexera-api --format json
   ```

5. If a stored API record is absent, confirm that the request reached `dexera-api`, occurred within retention, and that the daily Free-plan log allowance was not exhausted.

## Transactional email

Transactional delivery uses Cloudflare Queues with Resend idempotency and a dedicated DLQ. See the [transactional email operations runbook](docs/transactional-email.md) for failure handling, replay commands, and sending-domain authentication.
