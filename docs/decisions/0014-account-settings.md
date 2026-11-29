# ADR 0014: Changing usernames

Owner: Dexera maintainers | Reviewed: 2026-11-29

Status: accepted on 2026-11-29 by the owner's request. Extends
[ADR 0008](0008-usernames-and-passwords.md). Passwords are off
([ADR 0012](0012-passwords-off-on-free-plan.md)), so settings have none.

## Decision

- The account always comes from the session, never from the request. The write checks, in the
  same statement, that the session is still live and belongs to that account.
- `PUT /v1/account/username` follows the sign-up rules. It needs no reauthentication: a username
  is public and grants nothing. Saving the current name again stores nothing and costs nothing.
- Five changes an hour per account, counted by `AuthStore::admit_attempt`, which password sign in
  also uses. A key's purpose is part of its digest, so neither counts toward the other; an attempt
  has a client limit only when it has a client. They are stored in `password_attempts`, whose name
  is older than this use: renaming a live table would break the Worker that is being replaced.
- An old username is free for anyone at once, as the owner decided. There is no hold on it.

## Consequences

Text that mentioned an old name does not change, and someone else can take the name. A change
writes up to six D1 rows, bounded by the limit.
