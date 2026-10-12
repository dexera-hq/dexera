# Passkey sign-up preview

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Outcome and scope

The owner requested a UI-only sign-up journey: username, email verification, then passkey
creation, all as states of the existing Arc card. WebAuthn and backend integration are
explicitly deferred. Existing email/password authentication remains operational.

The preview is isolated from authentication callbacks. It uses a disclosed demonstration
code, never sends email, calls WebAuthn, creates an account/session or opens the dashboard.
Completion is labelled as a preview. Form values live only in the mounted preview.

## Acceptance

- Sign up with passkey opens username, email, code and passkey states in the same card.
- Field errors, incorrect code, resend, back navigation, cancellation and retry work.
- Editing an address requires the code step again; switching modes clears the preview.
- Completion cannot authenticate, including when a dashboard return path is present.
- Keyboard focus, reduced motion, long values, phone/desktop and both themes work.
- Existing email/password paths remain verified and the local preview is refreshed.

## Arc task

- [x] Find: read Arc MCP documentation for the installed free `login-centered` and `otp-input`.
- [x] Install: reuse their installed Button, Input and OTP dependencies.
- [x] Wire: keep preview state separate from live callbacks and authenticated completion.
- [x] Compose: reuse the same surface, motion and responsive layout.
- [x] Style and copy: semantic tokens, honest preview copy, free Hugeicons.
- [x] Review: Arc checklist, static checks and actual browser paths including failures.

## Validation

- `pnpm typecheck`, `pnpm check` and `pnpm build` passed. Logs are under
  `.artifacts/passkey-signup-preview/{check,build}.log`.
- `pnpm smoke tests/e2e/auth.spec.ts tests/e2e/terminal.spec.ts --grep 'a new account signs|wrong code|taken during verification|sending fails|auth routes|dashboard requires' --workers=2`
  passed all 12 desktop/mobile tests. This includes registration, code/password success and
  rejection, sign-out failure and retry, username conflicts, delivery failure, request
  validation and the dashboard return path. Log: `.artifacts/passkey-signup-preview/smoke.log`.
  Traces and reports: `.artifacts/e2e-2026-10-11T14-05-23.765Z-8751/`.
- Playwright CLI exercised the preview's actual UI: blank/invalid username and email,
  incomplete/incorrect code, successful code, preserved drafts, changing email and verifying
  again, cancellation and retry, mode switches while sending/creating, resend and its
  cooldown. Focus follows each state, errors and cancellation. No password field appears.
- The preview finished without auth network requests, credential calls, a session cookie,
  the authenticated card or a redirect, even with `?next=/dashboard/portfolio`.
- All five states passed 50 layout cases: both themes at 320, 390, 768, 1024 and 1440px.
  The DOM card stayed identical, one settled `h1` remained, every control was at least 44px
  tall and neither page nor card overflowed. Values included a 20-character username and a
  254-character email. Reduced-motion keyboard completion with the blue accent passed.
- Scripts, screenshots and the production-preview results are under
  `.artifacts/passkey-signup-preview/`; `layout.log` and `resend.log` report PASS. The first
  layout attempts used overlong usernames and correctly stayed at validation; the fixture
  was corrected to the actual 20-character limit without changing validation.
- Reviewed settled screenshots for both themes, phone/desktop, long values and code errors.
  An early screenshot caught the inherited field-message animation mid-frame; the settled
  production capture `code-error-dark-390.png` confirms the complete error is visible.
- The existing missing `/favicon.ico` returns 404; no new page errors were observed.
- Refreshed the built local preview at `http://127.0.0.1:38985/login`. No deployment occurred.

## Arc review

- [x] Type/copy: sentence case, semantic sizes, weights 400/500, corrective inline errors,
      honest preview claims and tabular countdown. No eyebrows, em dashes or uppercase text.
- [x] Color/surfaces: semantic tokens, one existing bordered surface, no added shadows,
      decorative gradients, nested cards or icon tiles. Free Hugeicons are retained.
- [x] Layout/components: reuse installed Arc inputs/buttons/OTP, one primary action and the
      existing responsive padding. Long values wrap. No Pro source or dependency is added.
- [x] States/motion: empty, pending, error, canceled and completed preview states are covered;
      transitions share the original smooth motion tokens and reduced-motion branch.
- [x] React: server-safe initial state, one mounted preview retains its fields across states,
      cleanup cancels pending timers, and preview callbacks cannot enter authenticated completion.
- [x] Accessibility: real labels/headings/buttons, shared keyboard focus, inline errors,
      polite announcements and 44px targets. No overlay/table-specific rules apply.
- [x] Responsive: all required widths, both themes and neutral/blue accents verified.

## Remaining boundary

WebAuthn, username availability, real email verification, recovery policy and account/session
creation remain backend work. Passkey sign-in and OAuth still report unavailable. This
preview cannot establish identity or grant access; the existing live email/password routes
remain separate. UI sources, frontend, security, the authentication decision and quality
documentation record these deliberate changes.
