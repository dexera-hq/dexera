# Cloudflare hosting, waitlist landing page and sign in

Owner: Dexera maintainers | Reviewed: 2026-11-30

## Objective

From the owner's request on 2026-10-08: adopt Arc as the main UI library (agent skill in the
repository, black and white theme, free Hugeicons), build a non-functional waitlist landing page
over a background video that reverses smoothly at its end, build sign in and sign up with the Arc
`login-centered` block and Resend email from `send.usedexera.com`, and host everything on
Cloudflare with automatic redeployment when `main` changes.

Out of scope: storing waitlist sign-ups, passkeys, single sign-on, legal pages and product features.

## Decisions

- Workers for both apps: OpenNext for Next, `workers-rs` for the Rust API, private service
  binding, D1, Resend ([ADR 0003](../../decisions/0003-cloudflare-hosting.md)). Pages is not used
  because Cloudflare's Next.js support targets Workers.
- Arc first, Hugeicons, black and white tokens ([ADR 0004](../../decisions/0004-ui-library.md)).
- Email codes and server sessions owned by Rust ([ADR 0005](../../decisions/0005-email-code-auth.md)).
- The background is re-encoded as a forward-then-reversed clip so a native loop reverses with no
  seeking; seeking backward in the browser stutters on inter-frame video.
- Passkey and SSO buttons from the block are hidden rather than simulated.
- The waitlist form validates and states plainly that nothing was saved.

## Acceptance criteria

- [x] Arc skill vendored in `.claude/skills/arc/`, MCP server in `.mcp.json`, registry configured.
- [x] Landing page at `/` with the video background looping forward and backward, still image
      under reduced motion, and a waitlist form that sends nothing.
- [x] `/sign-in` (now `/login`) sends a real code, verifies it, creates the account on first use, sets an
      HttpOnly session cookie, recognizes the session on reload and signs out.
- [x] Failure paths: wrong code, attempt limit, resend cooldown and hourly limits, delivery
      failure, storage outage, missing configuration, cross-site requests.
- [x] Both Workers build for Cloudflare; the web Worker reaches the API through the binding on
      workerd locally.
- [x] Deploy workflow and script: D1, migrations, secrets, both Workers, live readiness check.
- [x] First production deployment passes its post-deploy check: the four repository secrets
      were added on 2026-10-08, and Deploy run 46335381373 for `af5de04` (2026-11-30) ended with
      `Deployed and verified https://usedexera.com`.
- [x] A real code is delivered through Resend to an inbox (owner-confirmed, 2026-11-27).

## Validation record

Local, macOS, 2026-10-08:

- `pnpm check`: passed (formatting, boundaries, docs, contracts, types, harness, client, web,
  Clippy native and wasm, Rust tests).
- `pnpm build` and `pnpm smoke`: 18 browser tests passed on desktop and reduced-motion phone.
- The built OpenNext web Worker and the API Worker ran together under `wrangler dev`: health,
  code request, verification, `__Host-` cookie flags, session lookup, sign out, the scheduled
  cleanup handler and media delivery all behaved as expected.
- `wrangler deploy --dry-run` succeeded for both Workers (web about 1.3 MB gzip, API about
  272 KB gzip).
- The ping-pong video was checked frame by frame at the turn and in the browser:
  `currentTime` wraps from about 11.5 s to 0 with `loop` and no seek.

Remote CI (`verify`) passed on PR #131 for the commit before the consolidation below.

Production, 2026-11-27: Deploy run 45991857206 applied migrations (none pending), synced both
API secrets, deployed both Workers with the `dexera` D1 and `dexera-pictures` R2 bindings and
passed `/api/health`. A code request to Resend's `delivered@resend.dev` test address returned
`503 email_unavailable`: production D1 stored the code, and Resend refused the sender
`auth@send.usedexera.com`. PR #169 wrongly moved the sender to `auth@usedexera.com`, which
Resend also refused (`403`: domain not verified). Resend's API showed the real cause: its only
domain, `send.usedexera.com`, has `failed` verification because the DNS records were created
at `resend._domainkey` and `send` instead of `resend._domainkey.send` and `send.send`. The
sender is back on `send.usedexera.com` (#170). The three records were added the same day,
Resend reported the domain verified, and after Deploy run 46000276840 a production code
request to `delivered@resend.dev` returned `202` and Resend logged the code email as
`delivered`, and the owner received a production code in their inbox. The stale
`send` and `resend._domainkey` apex records were removed and `_dmarc.usedexera.com` was added
with `v=DMARC1; p=none;`, then raised to `p=quarantine` because the apex has no MX, SPF or other
DKIM selectors, so Resend is the only sender. Resend still reports the domain verified, and
production code requests still return `202`.

Consolidation, macOS, 2026-10-09 (no intended behavior change):

- Rust: typed credentials, digests, ids and `Timestamp`; limits as `Duration`; `Config` from
  one settings lookup; `?` on storage errors; D1 adapter futures made `Send` once.
- Contract: constrained values are named schemas built from the Rust constants; validators for
  every schema; request and token guards replace the web's restated limits.
- Web: one route contract (`lib/web-api.ts`), `sameOriginRoute`/`withJson`, shared site and
  wordmark; status page on Arc and CSS modules; Tailwind and the beUI button removed.
- Tooling: shared Cloudflare facts in `scripts/cloudflare.mjs` (D1 name, site URL,
  `worker-build` version from Cargo.lock), one CI setup action, `pnpm check:bundles`.
- `pnpm check` passed; `pnpm build` and `pnpm smoke` passed (18 tests); `pnpm check:bundles`
  passed (web about 1.16 MB gzip, API about 277 KB gzip). Landing, sign-in (email, error, code
  and signed-in steps) and status screenshots on desktop and phone were pixel-identical with and
  without Tailwind, apart from Next's development badge.

Review fixes, macOS, 2026-10-09:

- Code limits (cooldown, per-address and per-client caps) are checked in the D1 statement that
  stores the code; a failed delivery revokes its code instead of deleting it; IPv6 clients are
  grouped per /64; readiness reads at most one row; services are built once per isolate.
- Sign in shows the API's code expiry, shares `emailProblem` with the waitlist, and ignores a
  reply to a request made before the person changed step.
- Deploy runs only for the commit at the tip of `main`; manual runs are limited to `main`.
- `pnpm check`, `pnpm build` and `pnpm smoke` (20 tests) passed. The new parallel-request test
  also passed against the previous check-then-insert flow, because local D1 answers too fast
  for requests to overlap; it guards the single-code outcome, not the race itself.
- Not fixed: anyone can spend an address's hourly limits (see technical debt).

## Remaining risks

- Sign-ups are open to any address; accounts have no entitlements yet.
- Follow-ups are tracked in [technical debt](../tech-debt.md).

## Closing evidence (2026-11-30)

Every criterion is met on the evidence recorded above, not repeated here, and CI run 46334988671 on `af5de04`
(full scope, with the landing and auth browser tests) passed before that deploy. Sign in has
since changed: #140 shows passkey and provider choices that answer "unavailable", where this
plan hid them, and sign up asks for a username ([ADR 0008](../../decisions/0008-usernames-and-passwords.md)).
