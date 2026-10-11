# UI sources

Owner: Dexera maintainers | Reviewed: 2026-10-11

Dexera builds its interface from [Arc](https://uiarc.dev/) first. Another library is used only
when it has a specific pre-made component that Arc lacks. Icons come from the free
[Hugeicons](https://hugeicons.com/docs) set. Registry items are checked-in source; review a
registry item and its dependencies before installing it, and record it here.

## Arc (primary)

- Registry: `@uiarc` → `https://uiarc.dev/r/{name}.json`, configured in `components.json`.
- License: free items are MIT, copyright 2026 Elia Kuratli; the notice is kept in
  `src/components/arc/LICENSE`. Pro items need a licence and are not used.
- Installed on 2026-10-08 with `pnpm exec shadcn add` from `apps/web`. Registry response SHA-256:

| Item                    | SHA-256 (first 16) | Files under `src/components/arc/`  |
| ----------------------- | ------------------ | ---------------------------------- |
| `arc-foundation`        | `164a06f61891430f` | `foundation.css`                   |
| `arc-motion-tokens`     | `986546df7241f610` | `motion-tokens.ts`, `lib/`         |
| `button`                | `a87bfc7182d4372c` | `button/`                          |
| `input`                 | `6cf1b1f78bbfb29f` | `input/`                           |
| `otp-input`             | `607095b85bc09b4d` | `otp-input/`                       |
| `login-centered`        | `3fc5fde3daa0224f` | `blocks/login-centered/`           |
| `signup-form`           | `d28a9b36b04716ec` | `blocks/signup-form/`              |
| `password-field`        | `5990c94b69cc09c4` | `password-field/`                  |
| `arc-skill`             | `be04592c024b22d3` | `.claude/skills/arc/` (repository) |
| `tabs`                  | `76407a8e59ff51cb` | `tabs/`                            |
| `segmented-control`     | `02ca9d645e6eed2b` | `segmented-control/`               |
| `skeleton`              | `c4eb5550975c2609` | `skeleton/`                        |
| `alert`                 | `aaa26038ee991694` | `alert/`                           |
| `badge`                 | `1471ceb1ae9b67aa` | `badge/`                           |
| `chat-thread`           | `0689afd892235ba9` | `chat-thread/` (`ChatComposer`)    |
| `text-shimmer`          | `1e7bff48541186a4` | `text-shimmer/`                    |
| `empty-state`           | `0b841ed91e404f48` | `empty-state/`                     |
| `scroll-area`           | `7792e47990f38754` | `scroll-area/`                     |
| `user-menu`             | `ef016a7de2c4cbda` | `user-menu/`                       |
| `command-palette`       | `4fce306d9a1ffee8` | `command-palette/`                 |
| `dialog`                | `1f47479abe25fd2f` | `dialog/`                          |
| `avatar`                | `8d128c779fa302d8` | `avatar/`, `lib/arc-provider.tsx`  |
| `hover-card`            | `de801a662cee36bb` | `hover-card/`                      |
| `drawer`                | `42ec423a96b7913a` | `drawer/`                          |
| `tooltip`               | `7348cccf3b922ae4` | `tooltip/`                         |
| `dropdown-menu`         | `7c15289aff1979cf` | `dropdown-menu/`                   |
| `checkbox`              | `5aa9d53a1edfcc25` | `checkbox/`                        |
| `floating-button-group` | `db0c5625dcfd66ea` | `floating-button-group/`           |
| `popover`               | `5bfaa4af94c78364` | `popover/`                         |
| `mention-input`         | `b2a9bfc61e00144b` | `mention-input/`                   |
| `inline-edit`           | `7040d60275c468ae` | `inline-edit/`                     |

The second group was installed on 2026-10-09 for the trading terminal, with
`@radix-ui/react-tabs` 1.1.22, `@radix-ui/react-dialog` 1.2.0 and `@radix-ui/react-tooltip`
1.3.0 pinned. `select` (`7c70286e13eb3932`) and `chip-group` (`edd2ae7c66a82164`) were installed
for the market selector and removed when the market search replaced them. `dropdown-menu` was
added on 2026-10-09 for the assistant's attach menu, with `@radix-ui/react-dropdown-menu` 2.1.25
pinned; the `lucide-react` dependency it asks for was not added. `checkbox` was added on 2026-10-10 for
the Private option when creating a chat room, with `@radix-ui/react-checkbox` 1.3.12 pinned. `floating-button-group` (a chat message's hover actions) and `popover` (its reaction picker)
were added on 2026-10-10. `mention-input` was added on 2026-10-10 for @ suggestions in a chat
room's composer; the `lucide-react` dependency the CLI added was removed again. `inline-edit`
was added on 2026-10-10 for editing a chat message in place, and its `lucide-react` dependency
was removed the same way. The CLI stopped to ask about overwriting `tooltip`, which carries
Dexera's changes, so the floating button group's two files were written from its registry item
and `tooltip` kept; `@radix-ui/react-popover` 1.2.0 was already pinned. Arc's sidebar blocks are Pro, so the dashboard
sidebar is Dexera's own CSS module on Arc tokens, composed with `tooltip`, `drawer` and
`user-menu`.

`signup-form` and `password-field` were installed on 2026-10-11 with
`pnpm exec shadcn add @uiarc/signup-form @uiarc/login-centered`. Existing adapted
files were preserved. The CLI-added `lucide-react` dependency was removed.

Install more items with `pnpm exec shadcn add @uiarc/<id>` from `apps/web`, then format.
Components use CSS modules and the semantic tokens from `foundation.css`, which the root layout
imports once. Dexera's own components and pages follow the same pattern; there is no Tailwind. `src/app/theme.css` sets Dexera's black and white values on those tokens.
Geist and Inter load from the `@fontsource-variable` packages, so builds fetch no remote fonts.

### Deliberate changes

Each change is marked with a `Dexera:` comment in the source.

- `blocks/signup-form`: its form content is controlled by `login-centered`, which owns
  pending requests, field validation, email confirmation and success. The full-name field
  becomes Username. Unsupported SSO, product updates, placeholder legal links and simulated
  completion are removed. The password strength meter is advisory; acceptance rules still
  come from the Rust contract and shared credential validation. There is one shared card.
- `password-field`: free Hugeicons replace the drawn eye; `error` associates inline errors
  with the input. The reveal button is a 44px target, respects disabled state, and uses the
  shared focus rules. The password reveal animation changes opacity only.
- `blocks/login-centered`: the `background` slot accepts a page-owned photograph, with a
  translucent surface when backdrop filtering is supported and a solid fallback. It uses
  `signup-form` for registration and `password-field` for password sign-in. The active view
  is the page's `h1` inside `main`; actions have 44px targets, and password state is cleared
  on success. Rejected registration fields regain focus after the restored form commits.
  Auth pages locally use Arc's original corner tokens (34/26/18px).
- `blocks/login-centered`: both modes open on the passkey-first method chooser, with email
  fallback and Google/Apple/GitHub. Provider marks now use free Hugeicons. Password sign-in
  is an optional state of the same card. In the live app, passkey sign-in and SSO clicks show an
  inline unavailable message, never the source block's simulated success. The header mode
  switch underlines on hover; the footer keeps only its screen-reader status announcement.
  Sign-out failures stay visible inside the card. See the
  [method chooser plan](../../docs/plans/completed/auth-method-chooser.md).
- `blocks/login-centered`: `passkeySignupPreview` explicitly enables an isolated UI-only
  sign-up journey using the installed free `Input`, `OtpInput` and `Button`. Username,
  email, verification code, passkey creation and preview completion remain inside the
  existing card. `login-motion.ts` shares the original panel transitions. Back navigation,
  field/code errors, resend cooldown and cancellation retain the relevant draft values.
  The preview discloses code `482913` and cannot call live auth callbacks, WebAuthn or
  persistence. It never renders authenticated completion or the dashboard action. Leaving
  the flow discards its local state and timers. See the
  [passkey sign-up preview plan](../../docs/plans/completed/passkey-signup-preview.md).

The auth page's composition references the public
[immersive preview](https://uiarc.dev/components/blocks/login?variant=login-immersive):
full-bleed photography, a centered glass card and quiet page chrome. Its Pro source is not
installed or reconstructed. `public/media/auth-mountains.webp` is an original monochrome
landscape generated with the built-in Imagegen tool on 2026-10-11, encoded as a 77,622-byte
WebP (1672 × 941). It is served locally, preloaded and decorative; authentication works if
it fails to load. The prompt and verification evidence are in the
[redesign plan](../../docs/plans/completed/auth-page-redesign.md).

- `blocks/login-centered`: `onRequestCode`, `onVerifyCode` and `onSignOut` connect the email
  code steps to the real API (the upstream simulation remains when they are omitted);
  `passkey` and `providers` control method visibility; `productName`,
  `brand` and `initialAccount` brand the card and open it signed in; legal links render only when
  set; the mode switch is hidden once signed in; lucide icons are replaced by Hugeicons. Email
  validation uses `emailProblem` from `src/lib/email.ts`, the code expiry comes from the API's
  `expires_in_seconds`, and a reply to a request made before the person changed step is ignored.
- `blocks/login-centered`: `onPasswordSignIn` adds an optional password state
  (Username or email, Password, and Email me a code instead; the email step links back with Use
  your password instead). `onRegister` makes sign up ask for a username and password beside the
  email, checked with `usernameProblem` and `passwordProblem` from `src/lib/credentials.ts`;
  `onRequestCode` then receives the username, and the code step creates the account. Failures may
  name a `field`, shown under that input; a username or password refused at the code step returns
  to the form. Verify results carry `account`, the name to show, and the method list gains
  Password.
- `input`: `hideLabel` keeps the label for assistive technology but hides it
  visually.
- `blocks/login-centered`: `continueAction` renders the next step (the terminal link) above
  Sign out on the signed-in card. A new account's welcome reads "Your account is ready."
  without repeating the address.
- `command-palette` (the terminal's market search): `filters` renders controls under the search
  row, `CommandItem.trailing` adds content at the row's end, `resultsLabel`, `emptyTitle` and
  `emptyDescription` replace the command wording, and `className` with the
  `--command-row-height`, `--command-icon-size`, `--command-label-width` and
  `--command-results-height` variables sizes rows and the list. `CommandItem.action` puts a
  control (the room search's delete button) at the row's end: each row is now a `div` holding
  its option button and the action beside it, since a button cannot contain another, and
  `--command-action-width` reserves its space. When the row holding focus leaves the results
  (its action deleted it), focus returns to the search field. Upstream's stylesheet left a
  bare `.activeResult` selector that disabled the empty state's styles; it is removed.
- `dialog`: `flush` drops the body padding for content with its own, such as the palette.
- Corners stop at 10px. `theme.css` sets `--radius-control`, `--radius-panel` and
  `--radius-surface` to 10px and adds `--radius-small` (6px). Pill radii on elements that are
  not circles became `--radius-control` (buttons, the chat composer, suggestions, the user menu
  trigger, icon buttons) or `--radius-small` (badges, reactions, citation markers), and fixed
  radii above 10px in `chat-thread` and `drawer` read the tokens. Circles (avatars, logos, status
  dots, spinners) and thin handles keep `--radius-pill`.
- `chat-thread`: `ChatComposer` adds a `stacked` layout (the text on its own row above a toolbar
  at the end of the box: a plus to attach, then send with an up-right arrow) with a `tools` slot
  for more toolbar controls, `tokens` with `onTokensChange` and the handle's `toggleToken` for
  chips inside the text (attached context; Dexera's own `token-field.tsx`, a `plaintext-only`
  contenteditable, or rich text with plain-text paste where the browser lacks it, that copies
  each token's rendered chip in at the caret and never edits inside a chip, measured directly
  for the autosize, with `ChatDraft.parts` giving the text and tokens in order; `parts.ts` holds
  `ChatPart`, which takes the token id type, and `partsText`, `partTokens`, `trimParts` and
  `clipParts`), the handle's `clear` to empty the draft without sending, `ChatComposerTool`, a button
  styled like the attach button for `tools` (it forwards its ref, so it can trigger a menu, and
  stays lit while its menu is open), and `busy` with `onStop`, which turns the send button into a Stop
  button (`stop` label). `lib/icons.tsx` adds `Plus`, `ArrowUpRight` and `Square` for them.
  For chat rooms, `onTextChange` reports the plain text as it changes (the typing indicator),
  `onKeyDown` runs before the composer's own keys (Escape cancels a reply, the up arrow edits
  the last message), the handle's `insertText` inserts at the caret (Mention), and
  `TypingDots` is exported for the typing indicator.
- `mention-input`: `bare` drops the field's border and background for a field inside another
  box, and the `--mention-input-padding` and `--mention-input-line-height` variables set its
  metrics; `onKeyDown` runs for keys the open suggestions do not take, before its own; the
  handle's `mention` inserts a person as a whole mention at the caret. The popover's 18px and
  the options' 12px corners read `--radius-panel` and `--radius-control`.
- `inline-edit`: `editing` and `onEditingChange` open and close the field from outside (an Edit
  action) and report every change; `clickToEdit={false}` keeps the text plain and selectable
  until then, with no pencil or hover tint; `render` draws the text at rest (mentions set apart,
  "(edited)"); `actions="hint"` replaces the side buttons with a full-width muted field and
  "Escape to cancel · Enter to save" under it, as in Discord. `--inline-edit-ink` and
  `--inline-edit-leading` set the body variant's color and line height. `failureReason` turns
  what `onSave` rejected with into the failure message, in place of quoting the draft. Its
  actions share one
  `keepFocus` pointer handler. `lib/icons.tsx` adds `CircleAlert` and `Pencil` for it.
- `chat-thread`: `ChatComposer`'s `people` makes `mention-input` its plain text box, with
  `mention` on the handle (`insertText` types through it). `onSend` returning `false` refuses
  the draft, which stays in the box; `ChatThread` no longer passes its `onSend` promise to the
  composer, which never read it.
- `popover`: `PopoverAnchor` (Radix's `Popover.Anchor`) anchors the panel to an element that is
  not its trigger, such as the message toolbar whose button opens the reaction picker.
- `scroll-area`: `scrollbars="none"` draws no scrollbars; the area still scrolls and keeps its
  edge fades. The AI Elements suggestions' `scroll` layout uses it. `scrollbarSize="thin"` draws
  a 3px thumb (5px under the pointer, against 5px and 7px) in a 9px hit area, for dense panels
  such as the assistant's conversation.
- `dropdown-menu`: `trigger` replaces the labelled trigger with your own button (then `label`
  names the menu), `side`, `align` and `disabled` place and turn off the menu, and an item with
  `checked` becomes a `menuitemcheckbox` with a check at its end. The highlight follows
  checkbox items too. `onCloseAutoFocus` lets a pick send focus elsewhere instead of the
  trigger, such as back to the text it changed.
- `tooltip`: a compact dark bubble (`--surface-raised` with a thin light edge mixed from `--foreground`, `--foreground`
  text at `--text-xs`, `--radius-small` corners) replaces upstream's larger inverted one.
- `tabs`, `alert`, `empty-state`, `chat-thread`, `user-menu`, `drawer`, `command-palette`, `dialog`, `dropdown-menu`, `mention-input`, `inline-edit`: their `lucide-react` import now reads
  from `lib/icons.tsx`, which maps the same names to free Hugeicons. `lucide-react` is not a
  dependency.

## Hugeicons (icons)

`@hugeicons/react` with `@hugeicons/core-free-icons` (MIT, stroke rounded style). Render icons
with `<HugeiconsIcon icon={Mail01Icon} size={16} strokeWidth={1.75} />`. Do not add
`lucide-react` or another icon set; replace icons in newly installed registry items.

## Charting

[TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) 5.2.1
(Apache-2.0, copyright TradingView, Inc.) draws the terminal chart through
`src/components/trading-chart/` ([ADR 0007](../../docs/decisions/0007-interim-chart-library.md)).
It is an npm dependency, not registry source. Its licence asks for an attribution notice with a
link to TradingView; the chart keeps the library's attribution logo enabled for that purpose.

## Other registries

beUI's button was removed on 2026-10-09 with Tailwind
([ADR 0004](../../docs/decisions/0004-ui-library.md)). Before adding an item from another
registry, inspect it and its dependencies, port Tailwind classes to a CSS module on Arc's tokens,
and record its source, hash and changes here.

### Rare UI

[Rare UI](https://rareui.com) items that Arc has no equivalent for, ported on 2026-10-09 from
`github.com/swamimalode07/rare-ui` at `b4de46efe4eb` into `src/components/rare/`. Licence: MIT
with the Commons Clause and an attribution condition (`src/components/rare/LICENSE`). Using them
in the product is allowed; selling or redistributing the components themselves is not, each file
keeps the copyright header, and a visible link to rareui.com must stay where people can find it
(the README credits it).

| Item               | SHA-256 (first 16) | Used for                              |
| ------------------ | ------------------ | ------------------------------------- |
| `hook-sidebar`     | `8082e8ebdbd2a34f` | Dashboard sidebar sections (expanded) |
| `animated-counter` | `bb51e7568bd1254f` | Terminal price, change and 24h range  |
| `gooey-nav`        | `4594f1d5cc88121a` | Tool panel tabs, market type filter   |
| `delete-button`    | `04fb156b78724760` | Deleting a chat room or message       |

Changes: Tailwind classes became CSS modules on Arc tokens and colors come from tokens.
`hook-sidebar` takes links with icons and a controlled `activeIndex`, has no uppercase label,
and gives rows 44px touch targets. `gooey-nav` has tab semantics (`role="tablist"`, roving focus,
arrow keys, `gooeyTabId` and `gooeyPanelId` for panels) and no links; `semantics="radios"`
makes it a single-choice radio group that controls no panel, for the market search's type
filter; the `md` and `lg` sizes keep `sm`'s 10px radius. `delete-button` (from the
`rareui.com/r/delete-button.json` registry item on 2026-10-10, hash of its source file) takes a
`label` and `confirmLabel` for its trigger and confirming button, `size` (`sm` 32px for a list
row, `md` 38px beside a small floating toolbar, `lg` upstream's 48px) and `variant` (`tile`,
`floating` raised like the toolbar, `ghost` with only the bin until opened); its orange accent
is `--danger`, and the bin turns to it on hover and while open. Opening focuses the bin (Safari
leaves a clicked button unfocused), and while open, Escape with focus inside closes only the
confirmation: it is caught on the window in the capture phase, ahead of a Radix dialog's or
popover's document listener. The root takes its own ref, so `ref` is not a prop, and the check
mark's path is one constant. `fluid-orb` (`5baa8dd4831cb552`) was the assistant's first avatar and was removed when
bloub replaced it.

### bloub (assistant avatar)

[bloub](https://github.com/jeremy-prt/bloub) (MIT, Copyright (c) 2026 Jérémy Perret) at
`b4bb3c1b5f93`, an SVG recreation of the x.ai bot avatar, ported into
`src/components/bloub/` as Era, the assistant's avatar. `engine/` is upstream's framework-free,
clock-free `src/bot/` (`sample(t)` is a pure function of time) and `bloub-avatar.tsx` replaces
`BloubBot.vue`; each file keeps the copyright header and `LICENSE` is upstream's. The README notes
it is not affiliated with x.ai and that the MIT licence covers the code, not the design it
imitates.

Changes, each marked `Dexera` in the source: comments are English and the expression ids are
translated (`neutre` became `neutral`, and so on). There is no customizer, montage player,
export or i18n: `skins.ts`, `eyefit.ts`, `cycles.ts` and the Vue views are not ported, and the
caller sets `state` and `expression` in code. The body is upstream's measured `hexagon` profile
on every resting state (`baseBody`), and the resting gaze faces the viewer (upstream looks up
and right with a 13 degree tilt). Colors come from `--assistant`, `--assistant-highlight` and
`--assistant-eye` instead of a hex palette: the body shades from cyan to blue, the rings use the
same two tokens instead of a hue wheel, and the notification dot uses the highlight. A new
`searching` state loops three of `orbit`'s rings at a third of the speed while the eyes scan,
for tool calls. The pointer look faces the pointer straight on (upstream turns 26 degrees
towards a side panel). Also new: `minDwell` holds each state at least 2 seconds and then enters
only the latest request (`dwell.ts`), `playful` plays a random act every few seconds at rest
(`playful.ts`), `still` draws one frame, and the frame loop pauses offscreen and under reduced
motion.

### Market logos

Asset logos in `public/assets/markets/` come from
[web3icons](https://github.com/0xa3k5/web3icons) (`@web3icons/core` 4.0.58, MIT): the
`tokens/background` variant for BTC, ETH, SOL, XRP, DOGE, LINK, AVAX, SUI and ARB, and
`networks/background/hyper-evm` (Hyperliquid) for HYPE. They were extracted from the package's
SVG modules, with the `class` attribute dropped and nothing else changed; the package is not a
dependency. They keep their brand colors, the one exception to the black and white theme besides
the assistant and the chart's up and down colors. Other assets show a monogram.

### AI Elements

[AI Elements](https://elements.ai-sdk.dev) (Apache-2.0, Vercel) components adapted into
`src/components/ai-elements/`; see its README for the list and changes. The reasoning trigger
uses Hugeicons' `Brain03Icon`, `ChainOfThoughtHeader` takes an `icon` (the terminal passes
`FolderLibraryIcon`) and sizes to its label.

## Agent support

The Arc agent skill is vendored in `.claude/skills/arc/` (MIT) and the Arc MCP server is
declared in `.mcp.json`. The MCP server asks for an Arc account sign-in on first use; a free
account is enough. Never reconstruct Pro items.
