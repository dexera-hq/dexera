# User settings

Owner: Dexera maintainers | Reviewed: 2026-11-29

## Objective

The owner's request on 2026-11-29: "We will rework the user settings page, using uiarc, and taking
inspirations from good settings page that exists."

In scope: change the username, set or change the password, change or remove the profile picture,
and show the preferences the control center already keeps, from the same state. Out of scope:
public profiles, passkeys and single sign-on, billing, account deletion and email change. They
get no placeholder.

## Context

- [ADR 0008](../../decisions/0008-usernames-and-passwords.md),
  [ADR 0009](../../decisions/0009-r2-profile-pictures.md) and
  [the plan that deferred this page](../completed/usernames-passwords-pictures.md).
- PR #154 (`feat/account-personalization`, closed unmerged). Its review comment, "Retravaille
  l'UI/UX, c'est pas beau", says the look was the problem. Its screenshots show every field open
  in one long stack, each with its own Save button, at the same visual weight.
- PR #179 (`feat/watchlist`, open) takes migration 0005. This work needs no migration.

## Design

What other settings pages do, and what this one takes. Linear, Vercel and Stripe were looked at
through screenshots on saasui.design (which may be older than the live products), with Linear's,
Vercel's and GitHub's documentation; no signed-in account was opened.

| Source                             | Taken                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------- |
| Vercel account settings            | A title over a quiet text nav beside one bordered group; a URL a section  |
| Linear settings                    | Few, plainly named sections; preferences grouped by what they affect      |
| GitHub "Password & authentication" | Password apart from the profile; current password or an emailed proof     |
| Stripe settings home               | Each entry says in one line what it holds                                 |
| saasui.design pattern guides       | One save model per kind of setting, destructive actions beside the object |
| OWASP authentication cheat sheet   | Live session and current password; new session token afterwards           |

Not taken: Stripe's index page of tiles (three sections do not need one), a page-wide save bar
(Arc's `settings-page` and `security-settings` blocks are Pro and are not rebuilt here), red
danger zones (the only removal, the picture, can be uploaded again).

- `/dashboard/settings` (Profile), `/security` and `/preferences`. The nav is a column beside the
  content on wide screens, a row above it on phones.
- A section is one bordered group of rows: name and hint, current value, action. At rest the page
  reads as a summary, with no open form. Change unfolds the form in its row; Save, Cancel and
  Escape fold it, and focus returns to Change. One form is open at a time.
- Forms save explicitly; switches and the volume apply at once. Results show in the row.
- The picture's removal asks in place (`confirm-morph`).

## Decisions

Recorded in [ADR 0012](../../decisions/0012-account-settings.md).

## Acceptance criteria

- [x] Username: validated, unique, limited, owner only; the account menu shows it after saving.
- [x] Password: proved by the current password or an emailed code; other sessions end; this
      browser stays signed in; an account without one can set one.
- [x] Picture: any reasonable photo is cropped and scaled in the browser; removal confirmed.
- [x] Preferences and the control center change together, in both directions.
- [x] Desktop and phone, light and dark (theme attribute swapped), keyboard, loading, saving, error and success.
- [ ] Removing the Security section leaves the others working (separate by construction; the
      removal itself was not tried).

## Reused from PR #154

After review, reimplemented rather than merged: the owner-scoped username write that checks the
session, the compare-and-swap password change with a new session, and the guard on a password sign
in's session. Changed: statements after the first are gated on the new hash's unique salt instead
of `changes()`; attempts are counted apart from sign in, so a stranger cannot block the owner;
username changes are limited; an emailed code is a second proof. No UI, contract or test was copied.

## Evidence (2026-11-29, local)

| Command                                                 | Result                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm contracts:generate`                               | Four operations added                                                  |
| `pnpm check`                                            | Passed; 11 new Rust tests, 2 client tests, 2 web tests                 |
| `pnpm build`                                            | Passed                                                                 |
| `pnpm smoke` (full, three runs)                         | Never fully green: 108, 113 and 104 of 115 passed; see below           |
| `pnpm smoke settings.spec.ts` (3 each)                  | 45 of 45                                                               |
| `pnpm smoke` alerts, portfolio and terminal, one worker | 41 of 41, after they failed in the third full run                      |
| Walk on `pnpm dev` and the production build             | Passed at 1280 and 390 px, with refusals, light theme and focus checks |

The first full run's settings failures were mistakes in the new spec, since fixed. The second
failed one auth and one simulated chat test, which passed 3 of 3 afterwards. The third failed 11
alerts, portfolio and terminal tests at a load average of 31 to 40, with other work on the machine.
"Signing out of the dashboard" also fails without this change: 33 of 100 repeats on `main`
(417cc76), from a stylesheet aborted by the test's own navigation. It was left alone.

The walk found a form whose height froze while an error appeared, clipping Save; fixed. Walk
screenshots are in `.artifacts/user-settings/` (not committed).

## Remaining

- Production CPU time of one or two Argon2id hashes is unmeasured here. If passwords are dropped,
  remove the Security section (ADR 0012).
- Simultaneous password changes are tested on the memory store; on D1 only one at a time.
- The "couldn't be loaded" state of Security was not exercised in a browser; nor were a screen
  reader, Safari, Firefox or a real phone.
- The emailed code says "sign-in code", as it is one.
- The app ships dark only; light was checked by swapping the theme attribute.
