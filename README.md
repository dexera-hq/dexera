# Dexera

Cloudflare-native TypeScript monorepo managed with pnpm and Turborepo.

## Applications

- `apps/web` — React and Vite single-page app deployed to Cloudflare Pages.
- `apps/api` — Hono API deployed to Cloudflare Workers.
- `packages/db` — Drizzle schema and migrations for Cloudflare D1.

The initial platform bindings are D1 (`DB`) and R2 (`STORAGE`). Add other Cloudflare services only when an application requirement needs them.

## Development

Use Node.js 24 and pnpm 11:

```sh
pnpm install
pnpm dev
```

The default local ports are `5173` for the web app and `8787` for the API. Override them with `WEB_PORT` and `API_PORT`; set `VITE_API_URL` when the API is not at `http://localhost:8787`.

Useful commands:

```sh
pnpm check
pnpm format
pnpm db:generate
pnpm db:migrate:local
```

Conductor installs dependencies automatically and injects workspace-specific ports into `pnpm dev`.

## BeUI

The web app includes Tailwind CSS v4, shadcn semantic theme tokens, path aliases, and the public `@beui` registry. No components are installed initially. Use the connected BeUI MCP to choose a component, then run its pnpm install command from `apps/web`.

## Cloudflare setup

Wrangler configuration is the source of truth. Before enabling deployments:

1. Create D1 and copy its returned UUID into `apps/api/wrangler.jsonc`, replacing the all-zero placeholder:

   ```sh
   pnpm --filter @dexera/api exec wrangler d1 create dexera-db
   ```

2. Create the R2 bucket and Pages project:

   ```sh
   pnpm --filter @dexera/api exec wrangler r2 bucket create dexera-storage
   pnpm --filter @dexera/web exec wrangler pages project create dexera-web --production-branch main
   ```

3. Configure GitHub Actions:

   - Secret: `CLOUDFLARE_API_TOKEN`, with Workers Scripts, Pages, D1, and R2 edit permissions.
   - Variables: `CLOUDFLARE_ACCOUNT_ID`, `PRODUCTION_API_URL`, and `PRODUCTION_WEB_ORIGIN`.
   - Set `CLOUDFLARE_DEPLOY_ENABLED` to `true` only after the resources and variables are ready.

Merges to `main` then validate the repository, apply committed D1 migrations, deploy `dexera-api`, and deploy `dexera-web`. Pull requests run validation only.
