# ADR 0012: Changing usernames and passwords

Owner: Dexera maintainers | Reviewed: 2026-11-29

Status: proposed with the settings page, for the owner's review. Extends
[ADR 0008](0008-usernames-and-passwords.md).

## Decision

- The account always comes from the session, never from the request. Each write checks, in the
  same statement, that the session is still live and belongs to that account.
- **Username** (`PUT /v1/account/username`): the sign-up rules apply. It needs no
  reauthentication: a username is public and grants nothing. Five changes an hour per account;
  saving the current name again stores nothing and costs nothing.
- **Password** (`PUT /v1/account/password`): needs one proof, either the current password or a
  code emailed to the account's own address. A code alone already signs in, so it is no weaker
  than sign in. It is also how an account without a password sets one and how a forgotten
  password is replaced. The server takes the address from the session, and a code is spent in
  the transaction that stores the new hash.
- **Attempts**: 10 password changes per account and 30 per client per 15 minutes, counted before
  any hashing, as keyed digests in `password_attempts`. Account keys start with a purpose and
  cannot equal a username or address, so a stranger who fails sign in cannot block the owner's
  change. The client limit is shared with sign in. Codes keep their own limits.
- **Sessions**: a change ends every session of the account and starts a new one for this browser
  in one transaction. A compare-and-swap on the old hash makes the loser of a race change
  nothing. A password sign in stores its session only while the hash it checked is current, so
  one verified just before a change cannot outlive it.
- **Separable**: password routes, code and UI are their own modules. Without passwords, remove
  the Security section, its two web routes and `auth::account_password`.

## Consequences

Changing with the current password costs two Argon2id hashes in one request, with a code one.
Neither may fit the free plan's CPU limit; the hash settings are unchanged here. If the response
to a change is lost, the browser's old session has ended: the person signs in again with the new
password. An old username is free for anyone at once, and text that mentioned it does not change.
A username change writes up to six D1 rows, a password change about eight plus the ended
sessions, all bounded by these limits.

## References

- [OWASP: change password](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#change-password-feature)
