# User settings

Owner: Dexera maintainers | Reviewed: 2026-11-30

## Objective

The owner's request on 2026-11-29: "We will rework the user settings page, using uiarc, and taking
inspirations from good settings page that exists."

In scope: change the username, change or remove the profile picture,
and show the preferences the control center already keeps, from the same state. Out of scope:
public profiles, passkeys and single sign-on, billing, account deletion and email change. They
get no placeholder.

## Context

- [ADR 0008](../../decisions/0008-usernames-and-passwords.md),
  [ADR 0009](../../decisions/0009-r2-profile-pictures.md) and
  [the plan that deferred this page](usernames-passwords-pictures.md).
- PR #154 (`feat/account-personalization`, closed unmerged). Its review comment, "Retravaille
  l'UI/UX, c'est pas beau", says the look was the problem. Its screenshots show every field open
  in one long stack, each with its own Save button, at the same visual weight.
- PR #179 (`feat/watchlist`, since merged) took migration 0005. This work needs no migration.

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

- The owner then asked for "more creative design (e.g a pen ghost button overlapping with the
  avatar that means edit, etc.)" instead of buttons, so each thing is edited by touching it.
- And on the same day: "remove password for now entirely", free old usernames immediately, and
  make "a second pass on animation UI/UX, clarity of things (e.g description are sometimes too
  verbose), what should be a toast". Hence:
  - no password section, route or code, in line with
    [ADR 0012](../../decisions/0012-passwords-off-on-free-plan.md), merged meanwhile (#182). `main`'s
    password code is untouched;
  - one page without a nav, as two sections need none;
  - a toast shows only with Undo or Retry. Every result was one at first, until the owner said
    "Maybe the toast is too much if the edit icon already turns into a 'Saved' checkmark";
    what is wrong with the name stays on it;
  - hints that repeated their label are gone;
  - a picture shows at once and rolls back on failure, pictures fade over each other, the pen turns
    into a check, or an image while one is dragged over, the address gives way to the name's rule
    while typing, the Focus row folds, and the page settles in once. Reduced motion drops movement.

## Decisions

Recorded in [ADR 0014](../../decisions/0014-account-settings.md).

## Acceptance criteria

- [x] Username: validated, unique, limited, owner only; the account menu shows it after saving.
- [x] Picture: any reasonable photo is cropped and scaled in the browser; removal can be undone.
- [x] Preferences and the control center change together, in both directions.
- [x] Desktop and phone, light and dark (theme attribute swapped), keyboard, loading, saving, error and success.

## Reused from PR #154

After review, reimplemented rather than merged: the owner-scoped username write that checks the
session. No UI, contract or test was copied.

## Evidence (2026-11-29, local)

On the final code, with `main` at cffae43 (#183) merged:

- `pnpm check` and `pnpm build` passed, and both of CI's smoke shards run locally (64 and 63).
- The unsharded `pnpm smoke` passed 125 of 127. The other two were "signing out of the dashboard"
  (below) and the assistant's citations, intermittent on `main` too (#182), repeated afterwards: 30 of 30.
- Walked on `pnpm dev` at 1280 and 390 px: refusals, an outage, Undo, Retry, light theme. A touch
  context measured the name's check and cross at 44 px, and reduced motion without the entrance.

Found and fixed on the way: `inline-edit`'s side icons shrank to 2 px; a toast reused under its id
while closing closed with its Undo. An earlier `pnpm check` failed once on the API client's 10 ms
timer test, which passed on rerun. Earlier full smoke runs failed "signing out of the dashboard", a
stylesheet aborted by the test's own navigation, which also fails on `main` (33 of 100 at 417cc76).

CI failed twice on a1989db in "portfolio requires a session", which left the login page while it was
loading, so its files were aborted. `main` has the race too (11 of 200, against 4 of 100 here), but
this change's tests moved the shard boundary and put it where the server is still cold. The test now
waits for the login page: 300 of 300. The network check is unchanged.

## Cleanup of the touched area

At the owner's request, so each fact has one typed source:

- `Attempt` and `AttemptKey` replace the password-only types username changes borrowed.
- The username rule is the contract's validator and the API's own words; a test ties those words to
  the limits. Image types are a Rust enum in the contract. A picture carries the type it really is,
  where Undo and the preview called everything PNG.
- `leaveIfSignedOut` replaces 16 copies of the session-ended check, `components/visually-hidden`
  seven copies of its CSS, and `components/swap` a second implementation of the same motion.
- `features/settings` has `api.ts` and `use-picture.ts`; the component draws.
- "Signing out of the dashboard" and "portfolio requires a session" wait for the login page
  (`settled` in the fixtures) before leaving it. The first also caught `LoginRedirect` leaving
  while its own document was still arriving; it now waits for that. 600 of 600 together.

Then: `pnpm check` and `pnpm build` passed, both CI shards passed (64 and 63), the unsharded
`pnpm smoke` passed twice (127 of 127), `settings.spec.ts` 39 of 39 in three repeats, and the walk
passed again. One settings run was discarded: another task's `pkill` stopped its server.

## Remaining limits

- Simultaneous username changes are tested on the memory store; on D1 only one at a time.
- Safari, Firefox, a screen reader and a real phone were not tried, nor touch target sizes measured.
- The app ships dark only; light was checked by swapping the theme attribute.

## Closing evidence (2026-11-30)

Every criterion is met, on the evidence above and with `apps/api/tests/account.rs` and `tests/e2e/settings.spec.ts`; light
and dark were checked by hand, as above. Merged in #181.
CI run 46334988671 on `af5de04` (full scope) and Deploy run 46335381373 passed.
The limits above are in [technical debt](../tech-debt.md). A production picture upload has no
result of its own (see [quality](../../engineering/quality.md)).
