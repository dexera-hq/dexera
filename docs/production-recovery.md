# Production deployment recovery

Production deploys are bound to a CI-validated commit and record a recovery manifest as the
`dexera-production-recovery-<sha>-<attempt>` GitHub artifact. The manifest contains only safe
Cloudflare identifiers, the validated commit, and the D1 bookmark captured immediately before
migrations. It is retained for seven days.

## Diagnose a failed deployment

1. Treat a failed deployment workflow as unhealthy even when its summary says application code
   was rolled back. D1 migrations are never reverted automatically.
2. Download the recovery artifact and compare its validated commit, prior Worker version, prior
   Pages deployment, and pre-migration bookmark with the workflow summary.
3. Use the smoke-check `x-request-id` in Workers Logs. Filter allowlisted records by `requestId`,
   then by `event`, `status`, `provider`, or `errorClass`. Do not paste request bodies, headers,
   cookies, email addresses, or tokens into logs or incident notes.
4. Inspect the current application deployments:

   ```sh
   pnpm --filter @dexera/api exec wrangler deployments status --json
   pnpm --filter @dexera/web exec wrangler pages deployment list --project-name dexera-web --environment production --json
   ```

## Application rollback

The workflow automatically rolls Pages back before Worker when a Pages-stage failure occurs. It
rolls back only Worker when Pages has not changed. To repeat either operation deliberately:

```sh
pnpm --filter @dexera/api exec wrangler rollback WORKER_VERSION_ID --name dexera-api --message "Incident rollback" --yes
```

For Pages, select the prior successful production deployment in **Workers & Pages > dexera-web >
Deployments > Rollback to this deployment**, or call the Cloudflare rollback endpoint with a token
that has Pages Write permission:

```sh
curl --fail --silent --show-error --request POST \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/dexera-web/deployments/PAGES_DEPLOYMENT_ID/rollback" \
  --header "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  --header "Content-Type: application/json" \
  --data '{}'
```

Keep shell tracing disabled. Do not place literal tokens on the command line.

After rollback, export `PRODUCTION_WAITLIST_ENABLED` to either `true` or `false` and run the
backward-compatible checks:

```sh
pnpm production:smoke recovery
```

## Migration compatibility

D1 migrations must use expand/contract sequencing because remote migrations precede the new
Worker and application rollback does not revert D1:

1. Expand in an additive migration: add tables, columns with safe defaults or nullability, and
   indexes without removing or changing fields used by the prior Worker.
2. Deploy code that can operate against both the old and expanded representations, using dual
   reads or writes when a transition requires them.
3. Verify production and allow old application rollback targets to age out.
4. Contract in a later deployment only after no supported rollback version depends on the old
   representation.

Do not rename committed migration files and never apply remote migrations from a pull request.

## Deliberate D1 Time Travel

**Time Travel is destructive: a restore overwrites the database in place and cancels in-flight
queries and transactions.** Bookmarks have finite retention: currently seven days on the Workers
Free plan and 30 days on paid plans. Confirm the active plan and bookmark age before proceeding.

1. Stop application writes or otherwise place the service in an incident-safe state.
2. Record the current bookmark immediately before restoring; this is the undo target:

   ```sh
   pnpm --filter @dexera/api exec wrangler d1 time-travel info DB --json
   ```

3. Confirm the target bookmark from the recovery artifact and perform the interactive restore. Do
   not add `--yes` or automate this command:

   ```sh
   pnpm --filter @dexera/api exec wrangler d1 time-travel restore DB --bookmark PRE_MIGRATION_BOOKMARK
   ```

4. Securely retain the response's `previous_bookmark`. It identifies the state immediately before
   the restore and is the deterministic undo target.
5. Run the production recovery smoke checks and inspect correlated Cloudflare logs.

To undo a restore, deliberately restore to the recorded `previous_bookmark`, retain the new restore
response, and repeat verification:

```sh
pnpm --filter @dexera/api exec wrangler d1 time-travel restore DB --bookmark PREVIOUS_BOOKMARK
pnpm production:smoke recovery
```

See Cloudflare's documentation for [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/),
[Worker rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/),
and [Pages rollback](https://developers.cloudflare.com/pages/configuration/rollbacks/).
