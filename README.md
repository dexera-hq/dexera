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

Conductor automatically installs dependencies and assigns isolated ports. BeUI is configured through the connected MCP and the `@beui` shadcn registry; no components are installed yet.

## Deployment

The repository needs `CLOUDFLARE_DEPLOY_ENABLED=true` as a repository variable. The
`production` GitHub environment needs:

- Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
- Variables: `PRODUCTION_API_URL`, `PRODUCTION_WEB_ORIGIN`.

On `main`, CI validates the repo, creates or reuses `dexera-db`, `dexera-storage`, and `dexera-web`, applies D1 migrations, then deploys the Worker and Pages app. Pull requests only run checks.
