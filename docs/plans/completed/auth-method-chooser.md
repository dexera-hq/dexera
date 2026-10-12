# Authentication method chooser

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Scope and decision

Refine the [authentication page redesign](../completed/auth-page-redesign.md) after the
owner's visual review. Both sign in and sign up open on Arc's `login-centered` method
chooser: passkey first, email fallback, Google, Apple and GitHub. Password sign in remains
available as a state of the same card, per the owner's clarification. No route is added.

The owner explicitly chose the interface now and passkey/OAuth integrations later. These
buttons show an inline unavailable message in the live app and never invoke Arc's simulated
success. Existing email, registration and password APIs remain the only working methods.
Email registration still collects the username/password required by that backend, then
confirms the address. No backend policy, secrets, real-funds authority or contracts change.

## Acceptance

- Both modes open on the requested free Arc card, over the existing photographic page.
- The header mode switch underlines on hover, without a button background.
- Status text is removed from the visible footer; assistive announcements remain.
- Password and email are states inside the same card; their existing success/failure paths work.
- Passkey and SSO actions explain their availability in place and never create a fake session.
- Phone and desktop layout, keyboard flow, both themes and reduced motion are verified.

## Arc task

- [x] Find: reread Arc MCP's `login-centered` documentation and existing installed source.
- [x] Install: reuse the installed free block and its existing dependencies.
- [x] Wire: preserve the real callbacks and stop demo authentication for unavailable methods.
- [x] Compose: share the initial card across modes and retain the password state.
- [x] Style and copy: underline switch, quiet footer, free Hugeicons provider marks.
- [x] Review: Arc checklist, checks, build and actual browser flows.

## Validation

- `pnpm typecheck`, `pnpm check` and `pnpm build` passed. Logs:
  `.artifacts/auth-redesign/method-chooser-check.log` and `method-chooser-build.log`.
- The targeted authentication/terminal suite passed all 24 desktop/mobile tests. Artifacts:
  `.artifacts/e2e-2026-10-11T08-03-58.120Z-91888/`.
- After moving failed sign-out feedback into the card, reran the complete new-account flow
  on both projects with `pnpm smoke tests/e2e/auth.spec.ts --grep 'a new account signs'
--workers=2`: both passed. It now also checks visible sign-out failure, session retention,
  and successful sign-out after recovery. Artifacts:
  `.artifacts/e2e-2026-10-11T08-07-44.523Z-94115/`.
- The first run had five desktop failures because re-keying the method chooser during the
  mode transition briefly mounted two copies of its buttons. Keeping the shared card's key
  stable fixed the cause; the test assertions were retained. Failure evidence:
  `.artifacts/e2e-2026-10-11T08-01-47.173Z-90329/`.
- Browser checks clicked all four unavailable methods, verified their inline feedback and
  absence of a session, and exercised email/password states, keyboard password reveal,
  sign-up navigation and preserved registration details.
- Checked both modes in both themes at 320, 390, 768, 1024 and 1440px: no horizontal overflow,
  one heading, no initial form fields, 44px action targets and no visible footer status.
  Header hover has a transparent background and an underline. Blue accent was also checked.
- Screenshots live in `.artifacts/auth-redesign/chooser-*.png`. Final dark-mode captures use
  `chooser-final-{signin,signup}-dark-{390,1440}.png`; other representative files are
  `chooser-signin-light-390.png`, `chooser-signup-hover.png`, `chooser-password.png` and
  `chooser-unavailable.png`. Capture waits include the independent button-label transition.

Arc review: semantic colors and typography, one shared bordered surface, 4px-grid spacing,
one primary action per state, no new shadow/gradient, free Hugeicons, server-safe state,
stable keys, shared motion tokens and reduced motion, real labels/landmarks, shared keyboard
focus, inline errors and assistive announcements all pass. The inherited inactive ring
backdrop's mask is the only raw-color/gradient source-sweep hit. Product icons use the
required monochrome Hugeicons marks. No overlay or table rules apply.

This plan records local evidence only; WebAuthn, provider registration, OAuth callbacks,
real email delivery and deployment are outside scope. Those choices are an approved UI
preview, not working authentication integrations.

The owner's subsequent [passkey sign-up preview](passkey-signup-preview.md) request
replaces the sign-up passkey unavailable message with an isolated interactive journey.
Passkey sign-in and SSO remain unavailable; no authentication integration is added.
