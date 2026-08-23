# Transactional email operations

Transactional messages are published to `dexera-email` only after their associated D1 write succeeds. The Worker validates each versioned job before publishing and again before delivery. Resend receives a stable idempotency key, so Cloudflare Queue redelivery cannot create a second logical message. Retryable provider failures receive three delayed attempts before moving to `dexera-email-dlq`; invalid jobs and permanent provider or configuration failures are acknowledged after a safe structured failure record.

Both email queues retain messages for 24 hours. Queue bodies contain the minimum recipient and token-bearing action data needed for delivery. Do not inspect Queue bodies in the Cloudflare dashboard, copy them to tickets, or include them in logs.

## DLQ inspection and recovery

Use a dedicated, short-lived Cloudflare token scoped to **Account > Queues > Edit** for DLQ work. Export it as `CLOUDFLARE_QUEUES_TOKEN`, export `CLOUDFLARE_ACCOUNT_ID`, and never place either value on the command line:

```sh
pnpm email:dlq inspect
pnpm email:dlq replay --job-id <validated-job-uuid>
pnpm email:dlq discard --job-id <validated-job-uuid>
```

`inspect` non-destructively peeks at the DLQ and prints only Queue/job identifiers, version, kind, and attempts. `replay` validates the envelope, publishes the unchanged job to the primary queue, and only then purges the peeked DLQ copy. `discard` purges one validated job explicitly. Purge errors and warnings fail closed instead of reporting success. The tool uses the Queue peek/purge API directly, so the DLQ does not need an HTTP pull consumer. Malformed jobs cannot be replayed or explicitly discarded and expire with the 24-hour retention policy.

## Sending-domain authentication

Production email authentication is an operator-controlled DNS task:

1. In Resend, confirm the configured `send.usedexera.com` domain is verified and that both SPF and DKIM records pass.
2. In Cloudflare for the `usedexera.com` apex, open **Email > DMARC Management**, enable reporting, and confirm `_dmarc.usedexera.com` publishes a `v=DMARC1; p=none` record with Cloudflare's aggregate-reporting `rua` address.
3. Confirm delivered messages from every legitimate sender show DMARC alignment. Keep `p=none` for at least 30 days and resolve every legitimate alignment failure before moving to `quarantine`.
4. Keep `quarantine` for another stable 30-day reporting period. Move to `reject` only when every legitimate sender remains identified and aligned with no unresolved failures.

Do not commit Resend credentials, Cloudflare tokens, DKIM material, or provider-generated reporting addresses. DNS/dashboard verification happens after merge; pull requests provision no remote resource and send no real email.
