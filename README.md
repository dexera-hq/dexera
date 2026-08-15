# Dexera

Cloudflare-native pnpm/Turborepo with:

- `apps/web`: React and Vite on Cloudflare Pages.
- `apps/api`: Hono on Cloudflare Workers, with D1 and R2 bindings.
- `packages/db`: Drizzle schema and migrations.

## Development

Use Node.js 24 and pnpm 11:

```sh
pnpm install
pnpm dev
pnpm check
```

Conductor automatically installs dependencies and assigns isolated ports. The interface uses the BeUI components installed from the connected `@beui` registry.

Copy the local examples before starting the apps:

```sh
cp apps/api/.dev.vars.example apps/api/.dev.vars
cp apps/web/.env.example apps/web/.env.local
pnpm db:migrate:local
pnpm dev
```

The examples use Cloudflare's public Turnstile test keys. Replace the Resend placeholder only when testing email delivery. `.dev.vars` stays untracked and is copied into newly created Conductor workspaces through `.worktreeinclude`.

## Deployment

The repository needs `CLOUDFLARE_DEPLOY_ENABLED=true` as a repository variable. The `production` GitHub environment needs:

- Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `BETTER_AUTH_SECRET` (at least 32 random characters), `BOOTSTRAP_ADMIN_EMAILS`, `RESEND_API_KEY`, and `TURNSTILE_SECRET_KEY`.
- Variables: `PRODUCTION_API_URL`, `PRODUCTION_WEB_ORIGIN`, `PRODUCTION_RESEND_FROM`, `PRODUCTION_TURNSTILE_SITE_KEY`, and `PRODUCTION_WAITLIST_ENABLED` (`true` or `false`).

Use same-site HTTPS custom subdomains for `PRODUCTION_API_URL` and `PRODUCTION_WEB_ORIGIN` so credentialed secure cookies work as intended. The Resend sender must be on a verified domain.

On `main`, CI validates the repo, creates or reuses `dexera-db`, `dexera-storage`, and `dexera-web`, applies D1 migrations, deploys the Worker and its secrets atomically, then deploys the Pages app. Pull requests only run checks. To change the waitlist state, update `PRODUCTION_WAITLIST_ENABLED` and dispatch the deployment workflow; the frontend never overrides this Worker flag.
