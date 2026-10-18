# Usernames, passwords and pictures in R2

Owner: Dexera maintainers | Reviewed: 2026-10-10

## Objective

From the owner's request on 2026-10-10, after the first version of
[chat rooms](chat-rooms.md):

- Remove picture uploads and name changes from the chat; a settings page will add them later.
- Sign up asks for a unique username and a password.
- Sign in takes an email code, or a username or email address with the password.
- Move profile pictures to R2 file storage.

Out of scope: the settings page, password reset and change, passkeys and single sign-on.

## Decisions

- Accounts, codes and passwords: [ADR 0008](../../decisions/0008-usernames-and-passwords.md).
  Sign up checks the username before sending a code and before spending it. A code signs in only
  to an existing account. Passwords are Argon2id hashes. Password attempts are limited per
  username or address and per client.
- Pictures: [ADR 0009](../../decisions/0009-r2-profile-pictures.md). Bytes are in R2 under
  `avatars/<id>`, and the account row points at the one it shows. The upload, delete and serve
  routes moved from `/v1/chat/...` to `/v1/account/avatar` and `/v1/avatars/{id}`, ready for
  settings.
- Chat shows the username and the account's picture, joined from `accounts` in the message
  query. `RoomDirectory` no longer carries a profile, and `PUT /v1/chat/profile` is gone.
- The login block opens sign in on a password step that links to the email code step. Sign up
  shows Email, Username and Password, then the code step creates the account. Browser checks
  mirror the API's rules (`src/lib/credentials.ts`).
- The dashboard's user menu and Era's chat show the username and the account's picture.
- Migrations: `0002_chat.sql` and the D1 picture table had never shipped, so they were rewritten
  rather than migrated. `0003_account_credentials.sql` adds `username`, `username_key`,
  `password_hash` and `password_attempts`, and `0004_account_avatars.sql` adds `avatar_id`.

## Acceptance criteria

- [x] The chat has no name or picture editing; messages show the author's username and picture.
- [x] Sign up requires an email, a username unique ignoring case, and a password of 8 to 128
      characters, and a code confirms the address. A taken or reserved username is refused
      before any email is sent.
- [x] Sign in works with a username or address and password, and with an emailed code. A code
      for an address without an account creates nothing.
- [x] Wrong passwords, unknown names and accounts without a password are refused alike, and
      attempts are rate limited.
- [x] An account made before usernames existed can sign up with its address to get a username
      and password.
- [x] Pictures are stored in R2. Replacing or removing one deletes the old object, and a
      replaced picture is never served.
- [x] Username and password changes are implemented in the
      [account personalization plan](../completed/account-personalization.md).
      Profile picture settings are tracked in [their plan](../completed/profile-picture-settings.md).

## Evidence (2026-10-10)

| Command                             | Result                                                                                               |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `cargo test -p dexera-api`          | Passed: 16 auth tests (sign up, codes, passwords, limits), 2 picture tests, 8 chat tests, unit tests |
| `pnpm lint:rust`                    | Passed for native and `wasm32-unknown-unknown`                                                       |
| `pnpm contracts:generate`           | Regenerated; sign up, password sign in and account picture operations                                |
| `pnpm test:client`, `pnpm test:web` | 22 and 27 passed                                                                                     |
| `pnpm check`                        | Passed                                                                                               |
| `pnpm build`                        | Passed                                                                                               |
| `pnpm smoke`                        | 38 passed on desktop and phone                                                                       |

The first smoke run failed 10 tests, all in the specs: the outgoing password step still matched
`Email` while it animated out, Playwright's request context did not send the `Secure` session
cookie over http for the picture upload, and Era's test looked for the old email-derived name.
After fixing the specs, all passed.

In local `workerd`, requests that hash a password took 25 to 110 ms of wall time under the
parallel smoke load (up to about 250 ms in a cold isolate). Code-only sign in took 4 to 13 ms. A
headless Chromium run against the production build (`.artifacts/accounts-check/`) signed two
people up through the form, uploaded a 160 pixel picture through `/api/account/avatar`, and
chatted at 1280 and 390 pixels wide. Each saw the other's username, the picture served from local
R2, and initials for the person without one. The local development D1 was moved to the new
migrations by dropping the unreleased `chat_profiles` and `chat_avatars` tables.

## Remaining risks

- The Argon2id cost is measured locally only; production CPU time needs checking after deploy.
  The Workers free plan's CPU limit would not fit it.
- Anyone who knows a username can lock its password sign in for 15 minutes; email codes still
  work then.
- Password reset is still absent; email code sign in covers a forgotten password.
  Password changes are now implemented in the account personalization follow-up.
- R2 objects whose delete failed are never served but are not swept.
- Accounts made before usernames show a generated name until they sign up again with their
  address.
