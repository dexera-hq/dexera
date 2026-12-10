# ADR 0012: Passwords are off on the Workers free plan

Owner: Dexera maintainers | Reviewed: 2026-12-09

Status: superseded by [ADR 0024](0024-passwords-back-on.md) on 2026-12-09. Accepted on 2026-11-29 by
the owner's request, it suspended the password parts of
[ADR 0008](0008-usernames-and-passwords.md); usernames stay.

Superseded on 2026-12-09 by [ADR 0024](0024-passwords-back-on.md): on Workers Paid
([ADR 0022](0022-workers-paid.md)) the owner turned passwords back on, following the steps under
Consequences. The switch it introduced stays. What follows is the record of why they were off.

## Context

Dexera stays on Cloudflare's free plan, which allows
[10 ms of CPU per request](https://developers.cloudflare.com/workers/platform/limits/) with an
unquantified tolerance for occasional overruns. Measured on 2026-11-29 in local workerd with the
release build (Apple M5), an Argon2id hash took about 17 ms of CPU warm. A password sign in took
17.5 ms warm and 37 ms cold (median of the API isolate's CPU profile; 60 and 20 samples). No
OWASP-equivalent Argon2id setting fitted, and the settings that did are weaker. An email code
sign in took 1.3 ms warm and 16.4 ms cold.

## Decision

- `auth::password::PASSWORDS_ENABLED` is false. It sets `Services::passwords` in the Worker and
  is exported as `PASSWORDS_ENABLED` in the contract, so one constant controls the API and the web.
- Password sign in answers 403 `passwords_off` before it reads, counts or hashes anything.
- Sign up takes an email code and a username. One that still sends a password is refused with the
  same 403 before the code is checked, so a page opened earlier spends no attempt.
- Stored hashes, their column and the password code stay. Its tests still run with passwords on.
- Sign up no longer identifies its own writes by the password hash. It claims the code first
  (`consumed_at = -1`, only inside the transaction), then stores the account under that claim.

## Consequences

Everyone signs in with an email code, so sign in depends on email delivery, and people lose no
access by having set a password. Accounts made meanwhile have no password: before passwords are
turned on again they need a way to set one, as `register` refuses an address that has a username.
Turning them on needs the Workers Paid plan or a new decision about hashing cost, the constant set
to true, regenerated contracts, and the password browser checks restored. A cold code sign in can
still exceed 10 ms; production CPU time and 1102 errors need watching. Room passwords in chat are
keyed digests, not Argon2id hashes, and are unaffected.
