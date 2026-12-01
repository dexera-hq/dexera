# Moderation: operating it

Owner: Dexera maintainers | Reviewed: 2026-12-01

Who may do what is in [ADR 0017](../decisions/0017-chat-moderation.md).

## The first admin

No request can make one. After the migration is applied, someone with database access runs, for an
account that has signed up and chosen a username:

```sh
pnpm admin:grant <username>            # the local database
pnpm admin:grant <username> --remote   # production, with Cloudflare credentials
```

It gives the role and records it in the log as the operator's, in one transaction, and says whether
the account exists. `--revoke` takes the role back, for when an admin must lose it: admins cannot act
on each other. Everything else is done in the app, under Moderation.

## Retention

| What                | How long                                                            |
| ------------------- | ------------------------------------------------------------------- |
| Audit log           | A year, enforced by a trigger; the daily cron deletes what is older |
| Timeouts that ended | Until the next daily cron                                           |
