# ADR 0005: Email code sign in with server sessions

Owner: Dexera maintainers | Reviewed: 2026-10-10

Status: accepted on 2026-10-08 for the first sign in and sign up page. Amended on 2026-10-10 by
[ADR 0008](0008-usernames-and-passwords.md): sign up now also asks for a username and a password,
and a code signs in only to an existing account. Passwords were off from 2026-11-29 to 2026-12-09
([ADR 0012](0012-passwords-off-on-free-plan.md), [ADR 0024](0024-passwords-back-on.md)).
Amended on 2026-12-11 by [ADR 0025](0025-session-redirects.md): the redesigned sign-in pages
offer the email code and the password only. The passkey and single sign-on choices and the
passkey sign-up preview below were removed, and signing in goes straight to the dashboard.

## Decision

People sign in or sign up with a six digit code emailed through Resend. The first verified
code for a new address creates the account. The Rust API owns codes, accounts and sessions in
D1; Next route handlers only validate shape, check the request origin and set the cookie.

- Codes: CSPRNG, ten minute expiry, five attempts, single use, newest code only. Stored as an
  HMAC-SHA-256 digest bound to the code id and address, keyed by `AUTH_SECRET`.
- Limits: a 30 second resend cooldown, five codes per address and twenty per client IP per hour.
  The client IP comes from Cloudflare's `cf-connecting-ip` and is stored only as a keyed digest.
- Sessions: 256 bit random tokens, stored as SHA-256 digests, valid for 30 days, revocable.
  The browser holds the token only in an `__Host-` cookie that is HttpOnly, Secure and SameSite=Lax.
- Passkeys and single sign-on are hidden in the login block until WebAuthn and OAuth exist.

Superseded UI amendment on 2026-10-11 (removed by ADR 0025): the owner requested a passkey-first method chooser and explicitly
deferred WebAuthn/OAuth integration. These choices are now visible but report that they are
unavailable when selected; they never authenticate or create a session. Email and password
remain the working methods. See the [interface plan](../plans/completed/auth-method-chooser.md).

Further UI amendment on 2026-10-11: the owner requested an interactive passkey sign-up
preview through username, email verification and passkey creation within the same card.
This is separate from live authentication: a disclosed demonstration code advances the
preview, no email or WebAuthn request is made, and completion creates neither an account
nor a session. The [preview plan](../plans/completed/passkey-signup-preview.md) records this boundary.

## Consequences

Anyone with an inbox can create an account; accounts have no entitlements yet. Errors are
generic enough to avoid confirming whether an address has an account. Rate limits live in D1;
Cloudflare WAF rate limiting can be added at the edge if abuse appears.
