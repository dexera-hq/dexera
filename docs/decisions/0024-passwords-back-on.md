# ADR 0024: Passwords back on, and setting one in settings

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: accepted on 2026-12-09 by the owner's decision to turn passwords back on. Supersedes
[ADR 0012](0012-passwords-off-on-free-plan.md); restores the password parts of
[ADR 0008](0008-usernames-and-passwords.md) and extends [ADR 0014](0014-account-settings.md) with a
password setting.

## Context

Passwords were turned off on 2026-11-29 because an Argon2id hash did not fit the free plan's 10 ms
of CPU per request (ADR 0012). The account is on Workers Paid since 2026-12-09
([ADR 0022](0022-workers-paid.md)), and the API caps a request at `limits.cpu_ms` 750.

Measured on 2026-12-09 in local workerd with the release build (Apple M5), the same way as ADR 0012:
the API isolate's V8 CPU profile around each request (50 µs sampling, every tick but idle), against a
fresh local D1.

| Request                                    | Samples | Median  | Range        | Share of 750 ms |
| ------------------------------------------ | ------- | ------- | ------------ | --------------- |
| Password sign in, warm                     | 60      | 21.4 ms | 18.9 to 24.0 | 2.9%            |
| Password sign in, cold (first request)     | 20      | 48.5 ms | 45.4 to 51.7 | 6.5%            |
| Password change with the current one, warm | 10      | 38.6 ms | 36.0 to 39.5 | 5.1%            |

These are a little above ADR 0012's 17.5 ms and 37 ms, which used its own profiling script; dense
sampling adds some overhead. OWASP's first Argon2id recommendation (19 MiB, two passes, one lane)
fits more than ten times over, so the parameters stay. In production, the first production requests on 2026-12-11 used 94 ms for a password sign in and 80 ms to set a password after an email code, one request each, an eighth of the 750 ms cap and about twice
the local cold figure ([reading](../plans/completed/stream-reads.md#production-reading-2026-12-11)).

Accounts made while passwords were off have a username and no password, and sign up refuses an
address that already has a username, so they need another way to set one.

## Decision

- `auth::password::PASSWORDS_ENABLED` is true. The switch, its 403 `passwords_off` and its tests stay,
  so turning passwords off again is one constant.
- Settings set or change the password (`GET` and `PUT /v1/account/password`,
  `POST /v1/account/password/email-code`). The account always comes from the session. The new
  password follows sign up's rules, checked before anything is counted, hashed or spent.
- **A first password needs a fresh emailed code.** A session alone is not enough: a password is a
  lasting way in that outlives sign out and session expiry, so someone at an unattended or stolen
  session must not be able to create one. The code proves the mailbox, as sign up does. An account
  that has a password proves a change with it or with a code, so a forgotten password is replaced the
  same way. A current password sent for an account without one is refused with 403
  `email_code_required`.
- The code is a sign-in code under the same limits, in words that say it sets a password and that
  someone may be at the account if the person did not ask. Its five guesses apply as at sign in.
- A change stores the hash, spends the code, ends every session of the account and starts a new one
  for the request, in one D1 batch that does nothing unless the session is live, the hash is the one
  the proof was checked against and the code is unspent. A password sign in starts its session only
  while the hash it checked is still the account's, so a sign in racing a change cannot outlive it.
- Ten tries per account in 15 minutes (`Exact::ChangePassword`), counted apart from sign in's, so a
  stranger guessing at sign in never blocks the owner's settings. The routes' classes are `READ`,
  `AUTH` for the code (it sends mail) and `WRITE` for the change.

## Consequences

Accounts can sign in with a username or address and a password again, and sign up asks for one.
Accounts made while passwords were off set one from settings with a code. A change signs every other
device out. Each try costs one or two hashes (about 20 to 40 ms of CPU) and one attempt row; the
limit bounds both.

## Amendment: reset from the sign-in page

A forgotten password is reset from sign in, as people expect, rather than by signing in with a code
and going to settings. `POST /v1/auth/email-codes` takes `purpose: "reset_password"`, which only
words the email ("Your Dexera code to reset your password"); it is refused while passwords are off
or with a username. `POST /v1/auth/password-reset` takes the address, the code and the new password:
the password follows sign up's rules before the code is checked, the code is checked as at sign in
(five guesses), and the change runs through the same store batch as settings. Its authority is the
code alone (`ChangeAuthority::Code`, where settings has a live session), so a change with neither
cannot be written; it spends the code, ends every session and starts one. It grants nothing a
code sign in does not, since a code already signs in. An address without an account gets a code
like any other, and only someone holding the code learns there is no account (`no_account`). One
hash per matching code, so codes' limits bound its CPU; its class is `AUTH`.
