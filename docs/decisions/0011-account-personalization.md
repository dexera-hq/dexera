# ADR 0011: Account personalization and credential changes

Owner: Dexera maintainers | Reviewed: 2026-10-18

Status: accepted for the user's request on 2026-10-18.

## Context

Profile photo settings exist, but camera-sized images exceed the 64 KiB API limit. The user
also requested changing their username and password from settings. These changes extend
[ADR 0008](0008-usernames-and-passwords.md) and [ADR 0009](0009-r2-profile-pictures.md).

## Decision

- Resize images locally, keeping the server's existing format and size checks. Accept input
  files up to 10 MiB; validate decoded dimensions and cap output at 256px. Prefer PNG and
  fall back to WebP compression under the generated API limit. Do not upload originals.
- Resolve the account from the session, never from the body. Keep current username rules and
  enforce case-insensitive uniqueness in the atomic update, including simultaneous claims.
- Require the current password and rate-limit attempts by stable email and client. Store a
  fresh Argon2id hash through compare-and-swap and recheck session validity in the write.
- Update the hash, remove old sessions and insert one fresh session in the same transaction.
  D1 batch statements gate each write on the previous statement's change count. A failed
  compare-and-swap cannot revoke a winning request's session.
- Check the verified password hash again when inserting a password login's session. An old
  password verified before a concurrent change cannot create a session after it.
- Next keeps the replacement token in its existing HttpOnly cookie. Reload the document
  after success so open streams stop using the old token. The confirmation query carries
  no credential or authorization meaning.

## Consequences

No new database schema or service is needed. Code sign-in remains available to legacy
accounts, but setting a password without a current password needs a separate recovery flow.
Existing chat views refresh names on their next read; old usernames are reusable. Browser
decoding precedes the pixel check, while the source byte size is bounded before decoding.
There is no crop editor, identity-change email or remote deployment in this work.

## Evidence

The [implementation plan](../plans/completed/account-personalization.md) records tests and limits.
Password verification and session replacement follow
[OWASP's authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#change-password-feature).
