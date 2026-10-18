# Account settings sections

Owner: Dexera maintainers | Reviewed: 2026-10-18

## Objective and scope

Follow the owner's reference with Profile, Wallets, Security and Notifications panels.
Reuse installed Arc Tabs and existing account API paths. Wallet connections remain explicitly
unavailable: this change does not grant real-funds access. Notification switches use the
existing dashboard controls and browser cookie, not new account backend settings.

## Acceptance and steps

- [x] Arc tabs support pointer, keyboard, mobile and reduced motion.
- [x] Profile drafts survive switching panels; password success opens Security.
- [x] Wallets describes the unavailable connection state without invented balances or addresses.
- [x] Notification preferences update the shared control center and survive reload.
- [x] Validate username/password failure states and responsive layouts; record actual checks.

## Design and boundaries

The app layer injects an alerts-owned notification settings component into the settings
feature. Feature siblings do not import one another. Credentials and photo state remain
mounted while Arc panels are hidden. Existing browser-scoped controls preserve their scope.

Sources: [frontend](../../engineering/frontend.md), [architecture](../../../ARCHITECTURE.md),
[Arc sources](../../../apps/web/UI-SOURCES.md).

## Validation and remaining work

Implemented with no backend, contract, dependency or registry changes.

Passed commands:

- `node_modules/.bin/biome check` on the changed settings, notification and browser-test files.
- `node_modules/.bin/tsc --noEmit -p apps/web/tsconfig.json`.
- `node scripts/check-architecture.mjs`, `node scripts/check-docs.mjs`, `git diff --check`.
- `node .artifacts/settings-sections-review.mjs` against the running development stack.
  This registers an isolated test account, verifies keyboard tabs and hidden panels, retains
  username/password drafts, exercises username 503 and retry, password 403 and successful
  rotation, and verifies that Security opens after the full password reload. All four
  notification switches persist across reload and match the account menu's control status.
  All panels fit 390/768/1024/1440px in light/dark; a violet accent screenshot is included.

The focused script ran twice; the second run added real password rotation. Screenshots:
`.artifacts/settings-{profile,wallets,security,notifications}-{dark,light}-{width}.png` and
`.artifacts/settings-notifications-violet.png`. Desktop Notifications and mobile Wallets were
visually inspected. No browser credentials or real signing material are in those artifacts.

Added `tests/e2e/settings-sections.spec.ts` and updated the existing password scenario to
open Security. Ran `node_modules/.bin/playwright test --config .artifacts/profile-review.config.ts settings-sections.spec.ts --workers=2`
with `DEXERA_ARTIFACT_DIR` pointing to the existing dev run. The first run exposed a wrong
expected error for an empty new password; corrected it to the actual `Choose a password.`
message. On rerun all four desktop/mobile cases complete their scenario assertions but fail
the unchanged shared network diagnostics for aborted `/api/alerts` and `/api/notifications`
requests in development. Traces/screenshots are in `/tmp/dexera-profile-review`. This remains
an unsuccessful fixture-suite run; a clean production browser gate is outstanding.

The existing environment uses Node 22 although the repository requires Node 24 to 26.
The current Arc tabs/switch markdown endpoints were inaccessible; installed source and the
vendored Arc guide were inspected. No diagnostic gate was relaxed and no deployment is claimed.
Notification controls intentionally retain the existing browser-cookie scope. Wallet
connection support requires a separately scoped real-funds decision and implementation.
