# Profile picture settings

Owner: Dexera maintainers | Reviewed: 2026-10-18

## Objective and scope

Expose the existing authenticated avatar routes in a profile settings page accessible from
the account menu. Support preview, upload, replacement and removal. Username/password
changes, image cropping and cross-device preference storage remain separate work.

## Context and decisions

- [Account plan](../active/usernames-passwords-pictures.md) identifies the missing settings UI.
- [Frontend guide](../../engineering/frontend.md) defines session and import boundaries.
- Reuse Arc Avatar and Button without modifying registry source. A native file input
  behind an Arc secondary Button selects one small image; explicit Save applies it. The full Arc file-upload
  block's automatic multi-file upload and progress flow is unnecessary for this form.
- Keep the existing Rust validation and R2 lifecycle. Client checks are convenience only.
- Read size from the generated contract; accept PNG, JPEG and WebP up to 64 KiB.
- Refresh server account data after success so the shell and subsequent chat navigation use
  the saved photo. Preserve the current photo and selection on a failed save for retry.

## Acceptance criteria

- [x] Signed-out access returns to login with the settings return path.
- [x] Account menu opens settings on desktop and phone.
- [x] Preview, save, replace, reload and remove work against local D1/R2.
- [x] Invalid or oversized files are refused; failures are shown inline and can be retried.
- [x] Existing photos remain unchanged after a failed save or removal.
- [x] Keyboard controls, narrow layouts and both themes remain usable.

## Validation

- `pnpm typecheck`, `pnpm check` and `pnpm build` passed.
- `DEXERA_WEB_PORT=49257 DEXERA_API_PORT=49256 pnpm smoke tests/e2e/profile-settings.spec.ts --workers=2`: eight cases passed on desktop and phone. Coverage includes the real local D1/R2 lifecycle, shell photo refresh, login gate, invalid type/size/content, save and delete outages, retry, cancellation and keyboard navigation.
- The layout case captures dark/light views at 390, 768, 1024 and 1440px. Manual review of the light phone and dark desktop captures confirmed the neutral layout and visible keyboard focus. This is local browser evidence, not a full accessibility audit or physical-device verification.
- `DEXERA_WEB_PORT=49357 DEXERA_API_PORT=49356 pnpm smoke tests/e2e/terminal.spec.ts --grep 'signing out' --workers=2`: both existing sign-out cases passed.
- Initial test failures: the root test could not resolve a workspace package import; it now reads the generated contract by relative path. The next run passed six cases and failed two because a global alert locator also matched Next's route announcer; assertions now target the main form. No product checks were weakened.
- Passing profile artifacts: `.artifacts/e2e-2026-10-18T05-04-18.221Z-42913/`. Sign-out artifacts: `.artifacts/e2e-2026-10-18T05-04-59.124Z-45755/`.
- Final visual correction retains the selected filename while showing a preview. `pnpm build` and the eight profile cases passed again on the final code; artifacts are in `.artifacts/e2e-2026-10-18T05-05-58.482Z-48779/`. The final `pnpm check` also passed.

No remote CI, R2 bucket or deployment was exercised.

## Remaining limitations

Files must already fit the existing 64 KiB limit; there is no automatic resize or crop.
Other open tabs refresh account identity on their next navigation or reload.

## Photo picker visual follow-up (2026-10-18)

Replaced the visible native file control with an Arc secondary Button and camera icon,
selected filename and format/size guidance on a neutral bordered surface. The hidden file
input remains the browser file picker; keyboard focus stays on the visible button. Existing
browser tests now open the real picker through that button and check the selected filename.
`pnpm build`, focused Biome checks and `pnpm check:docs` passed. All eight existing
profile browser scenarios passed again, including opening the native picker from the new
button, selection of a filename, keyboard focus and the two-theme/four-width captures.
Artifacts: `.artifacts/e2e-2026-10-18T05-10-48.875Z-56998/`.
