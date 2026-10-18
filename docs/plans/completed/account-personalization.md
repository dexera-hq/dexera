# Account personalization

Owner: Dexera maintainers | Reviewed: 2026-10-18

## Objective

Add automatic profile image resizing, username changes and password changes to the existing
settings page. Keep the existing username/password rules and Rust-owned authorization.

## Decisions

- Reuse Arc Input and Button. Separate explicit forms and inline feedback for each operation.
- Resize bounded PNG/JPEG/WebP files in the browser; the API still accepts at most 64 KiB.
  Do not upload originals or introduce a server image decoder.
- Username uniqueness is case insensitive and decided atomically in storage. No client-supplied
  owner id. Existing messages join accounts so a new name appears on fresh reads.
- Password changes verify the current password, count attempts under the stable account email,
  compare-and-swap the hash and atomically replace all sessions with one fresh session.
- Password sign-in checks the verified hash again when inserting its session so a concurrent
  password change cannot be bypassed by an in-flight login. No password recovery flow here.
- Legacy accounts without a password cannot change one through this flow; code sign-in remains.
- Follow [OWASP authentication guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#change-password-feature)
  and the [security boundary](../../engineering/security.md). No real-funds authority changes.

## Acceptance criteria

- [x] Large valid photos become bounded images and persist after reload; corrupt, oversized
      input files and unsupported formats are refused without a save.
- [x] Username updates persist, refresh the menu and sign-in name, and refuse malformed,
      reserved or taken names. Concurrent claims cannot both succeed.
- [x] Password changes require an active session and the current password, enforce limits,
      rotate the cookie and revoke old sessions. Old passwords and stale writes fail.
- [x] Failures preserve form drafts, successful password updates clear password fields, and
      cross-origin or another owner's updates are refused.
- [x] Generated contracts, static checks, Rust tests, build and affected desktop/mobile paths pass.

## Steps and evidence

1. Implement storage operations and Rust routes with failure/race coverage.
2. Generate contracts and wire thin Next routes and Arc forms.
3. Add bounded browser resizing and verify actual upload output.
4. Run checks and browser coverage, update architecture/security/quality docs.

All four implementation steps are complete.

- `pnpm contracts:generate`: generated OpenAPI/types/validators; reviewed the two new routes,
  request shapes, account response and three credential error codes. No database migration.
- `cargo test -p dexera-api --test account --locked`: the initial fixture used the deliberately
  unsupported `SessionToken` Display trait; corrected it to `as_str`. The targeted tests then
  passed. The final full suite also includes the added legacy-account case (six account tests).
- `pnpm check`: passed formatting, architecture/docs/contract drift, types, 28 harness tests,
  31 client tests, 97 web tests, native/wasm Clippy and the complete Rust test suite.
- `pnpm build`: passed native Rust, wasm Worker and Next production build.
- `DEXERA_WEB_PORT=49257 DEXERA_API_PORT=49256 pnpm smoke tests/e2e/profile-settings.spec.ts tests/e2e/account-personalization.spec.ts --workers=2`:
  14 cases passed, including all new flows on desktop and phone. Artifacts:
  `.artifacts/e2e-2026-10-18T05-26-16.184Z-72655/`.
- The D1 concurrency follow-up initially returned two 401s before any write: its API request
  contexts did not send Secure loopback cookies before browser navigation. It now opens
  authenticated pages and sends requests through browser fetch, as the forms do. No assertions
  were removed. `pnpm smoke tests/e2e/account-personalization.spec.ts --grep 'concurrent account writes' --workers=2`
  with the same ports passed both desktop/mobile cases. Artifacts:
  `.artifacts/e2e-2026-10-18T05-29-07.538Z-81688/`.
- Total affected browser coverage: 16 passing cases across those two runs. Existing profile
  checks were scoped to their region because credential forms add their own live statuses.
- Arc review: existing Input/Button/Avatar only, semantic CSS tokens, one page container,
  explicit states, retained keyboard access and responsive layouts. Dark desktop and light
  phone captures were inspected; layout assertions cover 390, 768, 1024 and 1440px.

No remote CI, production account change or deployment was performed.

## Limitations

No password reset, username reservation history, image crop UI or remote deployment.

A lost password-change response can leave the new password active even if confirmation did
not reach the browser. Use the new password or existing email-code sign-in in that case;
there is no blind automatic retry. Source file bytes are bounded before browser decoding;
decoded dimensions are checked afterwards. The cosmetic success query is not evidence of
authorization. See [ADR 0011](../../decisions/0011-account-personalization.md).

The final documentation link check caught the old active-plan link after this plan moved
to completed; the inbound link was corrected and the check rerun.

## Avatar edit follow-up (2026-10-18)

At the user's request, the separate Choose photo area is removed. Clicking the avatar opens
the native picker; a pencil appears on hover/keyboard focus and stays visible on touch
devices. Existing preview, resize, save and removal behavior remains. The existing browser
cases now open the picker through the avatar button. `pnpm build`, focused Biome checks,
`pnpm check:docs` and all eight profile browser cases passed. The cases assert that the
pencil is hidden until desktop hover, visible on touch and visible at keyboard focus.
Artifacts: `.artifacts/e2e-2026-10-18T05-34-20.194Z-86710/`.
