# ADR 0008: Usernames and password sign in

Owner: Dexera maintainers | Reviewed: 2026-12-09

Status: accepted on 2026-10-10 by the owner's request. Its passwords were off from 2026-11-29
([ADR 0012](0012-passwords-off-on-free-plan.md)) and are back on since 2026-12-09, settable and
changeable in settings ([ADR 0024](0024-passwords-back-on.md)); usernames can be changed
since ([ADR 0014](0014-account-settings.md)). Amends
[ADR 0005](0005-email-code-auth.md): email codes stay, but they no longer create accounts.

## Context

Chat shows each author's name, and people need a stable handle that is not their email address.
The owner asked for sign up to require a unique username and a password, and for sign in to take
an email code, or a username or email address with the password. Changing names and pictures
moves to a settings page later.

## Decision

- **Sign up** asks for an email address, a username and a password. The API checks the username
  before sending a code (`POST /v1/auth/email-codes` with `username`), and the code proves the
  address before the account exists (`POST /v1/auth/accounts`). The code is spent in the same
  transaction that stores the account, so any refusal (a malformed password, a name taken
  meanwhile, an address that already has an account) leaves it usable. The code request does
  not say whether the address has an account, since only a code may prove that; when it has
  one, the web signs in to it with the same code. An account made by email code before this
  change has no username or password; signing up with its address gives it both.
- **Sign in** with a code (`POST /v1/auth/session`) signs in to an existing account only. Only
  someone holding the right code learns that an address has no account (404). Sign in with a
  password (`POST /v1/auth/password-session`) takes a username or an address.
- **Usernames** are 3 to 20 ASCII letters, digits or underscores, kept as typed and unique
  ignoring case (`username_key`). A few names that could pass for Dexera (`admin`, `dexera`,
  `era`, `support`, …) are refused as taken. Chat shows the username; an account without one
  shows a generated `Trader 3F9A1C2B77D0` (48 bits of its id, so two practically never match),
  which no username can take.
- **Passwords** are 8 to 128 characters, never trimmed, without control characters. They are
  stored only as Argon2id hashes (19 MiB, two passes, one lane: OWASP's first recommendation)
  in the PHC string format with a 16 byte random salt. Hashing runs in the Worker in pure Rust
  (`argon2`), so native tests and Workers share one implementation; a hash takes tens of
  milliseconds of CPU time, within the Workers paid plan's limits. There is no pepper, so
  rotating `AUTH_SECRET` never locks people out.
- **Attempts** at password sign in are counted before the password is checked: 10 per username
  or address and 30 per client per 15 minutes, stored as keyed digests (`password_attempts`).
  A wrong password, an unknown name and an account without a password get the same 401, and
  the unknown cases still spend a hash, so timing does not tell them apart.

## Consequences

Someone can lock another person's password sign in for 15 minutes by guessing their username;
email code sign in still works then, and the refusal says so. Usernames are public, so checking
whether one is taken reveals nothing new; addresses stay private until a code proves them.
There is no password reset from the sign in page: someone who forgets a password signs in with a
code and replaces it in settings ([ADR 0024](0024-passwords-back-on.md)). A Workers free plan's CPU
limit would not fit an Argon2id hash per sign in; Workers Paid does.

## References

- [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [Argon2 (RFC 9106)](https://www.rfc-editor.org/rfc/rfc9106)
