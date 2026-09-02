# Authentication redesign — design QA

## Visual truth

- Reference: beUI `signup-form` public preview and the installed block implementation in `apps/web/src/components/beui/signup-form.tsx`.
- Product direction: the approved Dexera full-height 44/56 editorial split, existing market-floor image, light form surface, compact mobile layout, no page scrolling at the two contract viewports, and the follow-up direction placing the Google alternative after the primary form.
- Reference capture: `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/beui-signup-form-reference.png` (1200 × 630).
- Implementation captures:
  - `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/dexera-register-desktop.png` (1280 × 720 CSS pixels, 1× capture).
  - `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/dexera-register-mobile-fr.png` (390 × 844 CSS pixels, 1× capture).
  - Side-by-side evidence: `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/auth-visual-comparison.png`.
  - Updated registration desktop: `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/dexera-register-desktop-google-below.png` (1280 × 720 CSS pixels, 1× capture).
  - Updated registration mobile: `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/dexera-register-mobile-google-below.png` (390 × 844 CSS pixels, 1× capture).
  - Updated sign-in mobile: `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/dexera-sign-in-mobile-google-below.png` (390 × 844 CSS pixels, 1× capture).
  - Before/after placement evidence: `/Users/sternatgregor/.codex/visualizations/2026/09/02/01a0606d-0c4d-7d92-a2ab-b1becd55efe5/auth-google-placement-comparison.png`.

The beUI marketing image establishes the restrained monochrome type and component direction; the installed block source is the detailed interaction truth for iconed inputs, touched-field validation, password reveal, strength feedback, and stateful submission. The Dexera split and desktop 2×2 field grid are intentional adaptations from the approved plan rather than mismatches.

## States and viewports checked

- English sign-in and registration at 1280 × 720.
- French sign-in and registration at 1280 × 720 and 390 × 844.
- Forgot password, reset password, and verify email at 1280 × 720 and 390 × 844 through the layout E2E.
- Registration with all field errors visible, strong-password feedback visible, invalid invitation handling, and Turnstile ready.
- Desktop image visibility, mobile image removal, primary-action visibility, reading order, and horizontal/vertical overflow.
- Primary-submit, separator, then Google ordering on sign-in and registration, including the tallest mobile registration state.

## Comparison findings

- P0: none.
- P1: none.
- P2: none.
- The full-page and focused form reviews show stable hierarchy, consistent field rhythm, readable image-overlay copy, and no clipped controls. The focused mobile review confirms that both the primary and Google actions remain fully visible after reordering.
- Runtime measurements were exact at both contract sizes: `1280 × 720` and `390 × 844`, with document scroll dimensions equal to the viewport.
- Typography and copy remain consistent with the source direction; the registration field now uses the concise `E-mail`/`Email` label requested.
- Spacing, colors, tokens, image crop and quality are unchanged by the scoped reordering and remain visually consistent.
- The small circular pet visible in captured screenshots is a Codex preview overlay, not application UI.

## Interaction and implementation checks

- Primary navigation, Google action, submit action, password reveal, touched-field validation, password strength, invitation errors, and Turnstile layout were exercised.
- Browser console was checked during the English desktop form review; no application errors were observed.
- Existing authentication behavior and public component interfaces remain unchanged.
- Automated layout coverage passes in Chromium for all five authentication routes and the tallest registration states.

## Iteration history

1. Replaced the previous oversized/card-based shell and empty black split with the approved full-height image composition.
2. Reordered registration to match sign-in and the beUI hierarchy, then introduced the desktop 2×2 field grid.
3. Tightened mobile spacing and reserved validation lines so error and strength states remain visible without page scrolling.
4. Rechecked English and French renders against the reference and approved layout contract; no remaining actionable visual mismatch was found.
5. Moved the separator and Google action below both primary forms, shortened the registration email label, then compared the old and new desktop/mobile captures side by side. The requested hierarchy is now explicit and all controls remain visible, including with five validation errors and password-strength feedback.

final result: passed
