# Authentication page redesign

Owner: Dexera maintainers | Reviewed: 2026-10-11

Follow-up: the [method chooser refinement](auth-method-chooser.md) records the owner's
subsequent request for the passkey-first card in both modes and an optional password state.

## Objective and scope

Replace the sign-in and sign-up presentation at `/login` with Arc's free
`login-centered` and `signup-form` blocks. Compose a photographic, full-screen
background inspired by the public `login-immersive` preview. Preserve password
and email-code authentication, registration confirmation, session handling and
the validated `next` destination. No backend or authentication policy changes.

## References and decisions

- [Centered login](https://uiarc.dev/components/blocks/login?variant=login-centered)
- [Sign up form](https://uiarc.dev/components/blocks/login?variant=signup-form)
- [Immersive preview](https://uiarc.dev/components/blocks/login?variant=login-immersive)
- [Frontend guide](../../engineering/frontend.md)
- [UI sources](../../../apps/web/UI-SOURCES.md)

The public immersive preview was opened in a browser in light and dark themes,
including its simulated email submission. Its visual composition is a full-bleed
mountain photograph, a centered translucent card, a small brand at the top left
and a mode switch at the top right. Its Pro source is not accessed or installed.
Dexera keeps its monochrome tokens, supplies an original background, and uses its
existing real authentication callbacks. Unsupported social providers, product
updates and placeholder legal links remain absent.

## Acceptance criteria

- Sign in uses the centered card; sign up uses the signup form with username,
  email, password reveal and strength feedback, then the existing code step.
- Both modes share the photographic page and a readable glass surface, with a
  solid fallback when backdrop filtering is unavailable.
- Password and code sign-in, registration, wrong credentials, delivery failure,
  taken usernames, resend cooldown, sign-out and return destinations still work.
- One page heading, keyboard access, meaningful async feedback, reduced motion,
  light/dark token compatibility and no overflow at 320, 390, 768, 1024 and 1440px.
- Required static checks, production build and relevant browser tests pass.

## Arc task

- [x] Find: inspect the three references and their MCP documentation.
- [x] Install: preserve the adapted login block and install signup/password field.
- [x] Wire: use real callbacks and existing validation and code handling.
- [x] Compose: photograph, card, page chrome and responsive spacing.
- [x] Style and copy: semantic tokens, honest copy, Hugeicons only.
- [x] Review: Arc checklist, static checks and real browser paths.

## Implementation

The free signup block is controlled by the existing auth flow, so its details survive
verification and field corrections. Username replaces the source's full-name field. Both
password forms use the free `password-field`, with Hugeicons and a 44px reveal control.
The signup meter is advisory and reads the existing minimum length from the API contract.

The shared card owns the active `h1` and sits inside `main`. Its photographic background
is supplied by the auth feature; Arc's 34/26/18px corner tokens are scoped to this page.
Light and dark surfaces use semantic tokens, a 24px backdrop blur and a solid fallback.
Normal page actions have at least 44px targets. Transitions use transform and opacity;
the existing spring only measures the changing card height. Password state clears on success.

Keyboard verification found a race in the existing return from a rejected registration:
a zero-delay timer tried to focus the field before React mounted it. Focus is now handled
after the restored form commits. A browser regression creates a real competing local
account between the availability check and confirmation, then asserts preserved details
and focus on the rejected username.

## Arc review

Reviewed against `.claude/skills/arc/checklist.md` for the active authentication path.
Shared upstream behavior outside this path is unchanged.

- [x] Sentence case, no eyebrows, uppercase transforms or em dashes; headings have no period.
- [x] Weights 400/500 and token type sizes; action labels and error recovery are explicit.
- [x] Changing code countdown digits retain tabular alignment and reserved width.
- [x] Semantic colors; status feedback has text, and the strength meter uses status tokens.
- [x] Cards use a border; no added glows, gradients, colored shadows or decorative icon tiles.
- [x] No nested card or doubled page gutter; one centered column with aligned fields.
- [x] Spacing follows the Arc grid; original card and control geometry is restored locally.
- [x] Existing Arc blocks fit each region, with adaptations documented in UI sources.
- [x] One primary action per step; unsupported providers and placeholder links stay absent.
- [x] No Pro source retrieved or reconstructed; only the public composition informs the page.
- [x] Initial, pending, error, success, cooldown and long-content states were exercised.
- [x] Motion uses shared tokens, stable keys, transform/opacity and measured height springs.
- [x] Reduced motion is respected; server rendering has no browser-only initial values.
- [x] Keyboard focus uses Arc's shared outline; icon buttons have specific accessible names.
- [x] Real labels, one active heading, landmarks, associated errors and async announcements.
- [x] No horizontal overflow in both modes and themes at 320/390/768/1024/1440px.
- [x] Visible main/header actions meet 44px targets; password reveal works with Tab and Space.
- [x] Neutral and blue accent checks remain readable. Overlay/table rules are not applicable.

Automated source sweeps found only existing, inactive ring-backdrop mask colors and branded
Google logo colors. The photograph's `sizes="100vw"` is image source selection, not a CSS
width. No new raw UI colors, custom focus outlines or arbitrary type sizes were introduced.

## Original background

Generated with the built-in Imagegen tool on 2026-10-11 and encoded as WebP without changing
the composition. Saved asset: `apps/web/public/media/auth-mountains.webp`, 1672 × 941,
77,622 bytes. It is local, decorative and preloaded. The form remains usable without it.

Prompt:

> Create a photographic background image only for the Dexera sign-in webpage. Wide landscape
> 2048x1152 or similar 16:9. Fine-art black and white mountain landscape at dusk, layered
> alpine mountain ridges receding into mist, crisp dark rocky foreground in the bottom quarter,
> softer distant peaks through atmospheric haze across the middle third, wide quiet sky with
> thin wispy clouds across the upper half. The center should stay visually calm because a
> 420px-wide authentication form will be placed there. Dramatic but understated, natural
> analogue photography, silver gray and charcoal monochrome only, realistic detail, soft
> directional evening light, refined editorial quality. The horizon sits just below the
> vertical midpoint. No snow-dominant mountains, no people, no buildings, no text, no logo,
> no borders, no UI, no artificial glow. Create an original natural landscape composition,
> not a copy of any particular photograph.

## Validation and limitations

- `pnpm install --frozen-lockfile`: passed.
- `pnpm doctor`: passed.
- `pnpm check`: passed after the keyboard correction and image-failure handling;
  output in `.artifacts/auth-redesign/check.log`.
- `pnpm build`: passed on the final implementation;
  output in `.artifacts/auth-redesign/build.log`.
- Targeted production smoke: all 24 tests passed in 1.5 minutes on desktop Chromium and a
  reduced-motion phone, including the added registration correction regression. Command:

  ```sh
  pnpm smoke tests/e2e/auth.spec.ts tests/e2e/terminal.spec.ts --grep 'account signs|wrong code|taken username|taken during verification|address that|emailed code|second request|parallel code|sending fails|auth routes|dashboard requires|signing out of' --workers=2
  ```

- Browser inspection: 20 mode/theme/viewport combinations, plus blue accent, long email,
  keyboard password reveal, preserved details after registration rejection and photo failure.
  Screenshots are in `.artifacts/auth-redesign/`; the representative files are
  `signin-dark-1440.png`, `signup-dark-1440.png`, `signin-light-390.png`,
  `signup-light-390.png`, `code-long-email-390.png`, `signup-correction-390.png` and
  `photo-fallback-390.png`.
- In-app browser preview timed out; Playwright opened and exercised the reference.
- Direct registry download stalled; the installer completed using the local HTTP proxy.
- The first smoke run had 10 strict-locator failures because `Password` also matched the new
  `Show password` control. Password locators now require an exact label. All existing
  behavioral assertions remain in place. Failure traces:
  `.artifacts/e2e-2026-10-11T07-33-23.772Z-77315/`.
- Previous passing smoke runs:
  `.artifacts/e2e-2026-10-11T07-34-07.783Z-77954/` and
  `.artifacts/e2e-2026-10-11T07-37-56.972Z-79118/`.
- Final 24-test smoke artifacts: `.artifacts/e2e-2026-10-11T07-44-00.704Z-82041/`.
- The visual browser reports a pre-existing missing `favicon.ico`; no uncaught JavaScript
  errors were observed. The deliberate photo-failure check adds an expected 404.
- A final screenshot wait matched only a relative image URL and timed out after Next Image
  normalized it to an absolute URL. The capture check now accepts either representation.

This plan records local evidence only. Authentication uses local D1 and logged email codes
in the smoke stack. Remote CI, deployment and real email delivery were not exercised here.
No real-funds access or new execution authority is introduced.
