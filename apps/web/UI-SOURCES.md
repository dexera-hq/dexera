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
| `toast-stack`           | `77a9ed73a6fc7a4f` | `toast-stack/`                     |
| `notification-center`   | `f0e63cd57d4a5db9` | `notification-center/`             |
| `select`                | `7c70286e13eb3932` | `select/`                          |
| `switch`                | `bc3b514941718cf6` | `switch/`                          |
| `date-picker`           | `aaff3c9e6cce6e44` | `date-picker/`                     |
| `calendar`              | `32e08f588540031c` | `calendar/`, `lib/use-today.ts`    |
| `time-picker`           | `1ead4f69820e5c33` | `time-picker/`                     |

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
`user-menu`. For alerts, `toast-stack`, `notification-center` and `select` (again, for the alert
form) were added on 2026-10-10 with `@radix-ui/react-select` 2.3.8 pinned and the
`lucide-react` the CLI added removed. The CLI stopped to ask about overwriting `avatar`, so
`notification-center`'s files and then `switch`'s (with `@radix-ui/react-switch` 1.2.6 pinned)
were written from their registry items. `date-picker` (with `calendar`, which it imports) and
`time-picker` were added on 2026-10-10 for the alert form's expiration; the `lucide-react` the CLI added was
removed, and `@radix-ui/react-popover` 1.2.0 was already pinned. Arc's control center is Pro, so Dexera's
(`features/alerts/control-center.tsx`, with `session-dial.tsx`, `level-meter.tsx` and
`swap.tsx`) is rebuilt without its source from the live demo at
`uiarc.dev/components/control-center`: its published structure, styles and documented
keyboard and motion behavior were read from the page, and its animations sampled while
interacting, on 2026-10-10. Differences: corners stop at 10px instead of 30 and 22, the active
accents are the foreground rather than `--accent`, it uses `popover`, `switch` and `button`
from Arc and Hugeicons, the panel grows to hold a detail instead of having one fixed height,
there is no text size meter, Focus picks what a session is for (Session, Backtest, Research)
rather than a mode, the Notifications detail chooses kinds (alerts, chat mentions) rather than
channels, the third tile is Streaming, the volume icon deafens, and the details have no
notes or people footers.

Install more items with `pnpm exec shadcn add @uiarc/<id>` from `apps/web`, then format.
Components use CSS modules and the semantic tokens from `foundation.css`, which the root layout
imports once. Dexera's own components and pages follow the same pattern; there is no Tailwind. `src/app/theme.css` sets Dexera's black and white values on those tokens.
Geist and Inter load from the `@fontsource-variable` packages, so builds fetch no remote fonts.

### Deliberate changes

Portfolio added these free Arc items on 2026-10-11 using
`pnpm exec shadcn add @uiarc/metric-card @uiarc/line-chart @uiarc/sortable-data-table` from
`apps/web`. `animated-counter` is a registry dependency. Existing shared files were preserved.

| Item                  | Registry response SHA-256 (first 16) | Use                         |
| --------------------- | ------------------------------------ | --------------------------- |
| `metric-card`         | `e068e8a22452ccee`                   | Portfolio overview          |
| `animated-counter`    | `01046ee4db66aa33`                   | Exact metric values         |
| `line-chart`          | `a72f88f0719d76ff`                   | Equity and drawdown         |
| `sortable-data-table` | `23e37213b102763f`                   | Positions and closed trades |

Portfolio also composes the existing segmented control, input, drawer, alert, skeleton,
empty state and button. Adaptations to the new items:

- `metric-card` forwards optional `prefix` and `decimals` to the counter for exact USD cents.
  It starts at the actual balance instead of rolling from zero, removes the resting shadow,
  keeps changes neutral and uses token radii. `--counter-text-size` controls the counter's
  size with the existing type scale; metric cards use `--text-2xl`.
- `animated-counter` uses the foreground token for its alpha mask instead of a raw black.
- `line-chart` keeps shared keyboard focus (removes `outline: none`), uses token radii,
  a plain loading surface and 44px legend touch targets. Portfolio supplies semantic series colors
  and Arc’s bounded monotone smoothing for Equity, Unrealized and Drawdown. Realized
  uses a local `step` interpolation that holds the value until each closing date.
  `includeZero` defaults to true; equity opts out to show its observed range. The chart clips
  gliding/hidden tooltips so a viewport resize cannot enlarge the page.
  Its screen-reader table sits in a clipped one-pixel wrapper anchored to the figure, retaining
  native table semantics without allowing the table's intrinsic width to enlarge the page.
  Comparison tooltip dates wrap inside the existing tooltip width on phones.
  The portfolio line-chart unification also reuses this installed component in asset panels:
  local `domain` bounds preserve shared/independent scales; a series-level `domain` keeps the
  explicitly labeled portfolio context on its own scale without altering the source values.
  `activeIndex` synchronizes the crosshair, `keyboardNavigation={false}` delegates to the
  grid's shared date slider, and `tooltip={false}` uses the existing synchronized readouts.
  The 48px value gutter, strokes, tint, grid, dots and axis type remain shared with Performance.
  Narrow plots keep just the latest date label so dates cannot overlap. Step paths and cursor values stay on closing-day boundaries during
  morphs. These are documented local extensions to the public free Line chart API, reviewed
  at https://uiarc.dev/components/line-chart on 2026-10-11; no new registry install is needed.
- `sortable-data-table` imports the existing Hugeicons mapping. Its mobile sorting targets
  are at least 44px and wrapped record fields have readable spacing. Column renderers add
  mobile labels for prices, size and fees. The CLI's `lucide-react` dependency was removed.

Each change is marked with a `Dexera:` comment in the source.

Portfolio analytics originally installed the free `sparkline` item with
`pnpm exec shadcn add @uiarc/sparkline` on 2026-10-11 (registry response SHA-256 prefix
`bd311156bd460d88`). The only component adaptation preserves shared focus and token radii;
the overview supplied semantic colors and hid redundant sparkline captions. Those duplicate
overview cards were removed on 2026-10-12; the reusable Arc components remain installed.
No new dependency was added.

At the owner's explicit request, these public Pro previews inform feature-owned compositions:

- [KPI drilldown](https://uiarc.dev/components/blocks/kpi-drilldown): three monetary cards
  initially expanded into charts and asset/side tables, then became static summaries. The
  owner's latest follow-up removes the cards entirely because they repeat Performance.
  The date range and period control now lead directly into Performance's value tabs and chart.
- [Metrics dashboard](https://uiarc.dev/components/blocks/metrics-dashboard): the Performance
  panel retains four interactive value tabs, a sliding underline, a single chart and Compare
  checkbox. The owner's clarification on 2026-10-12 excludes Performance from the switch to
  [Segmented control](https://uiarc.dev/components/segmented-control). Arc MCP confirmed the
  installed free component's controlled API, shared selection pill, roving buttons and
  keyboard/overflow behavior. The six other view selectors reuse it. A feature-owned
  `view-controls.module.css` class restores Arc foundation's 1.125rem control radius, which
  Portfolio's 10px token had overridden; selection radii remain derived by Arc itself. A live
  reference comparison then identified the inherited 44px button height (52px overall) and
  Dexera's darker surfaces as remaining differences. The scoped class now restores Arc's
  36px button / 44px overall height and neutral dark surface, muted surface, foreground and
  border tokens from foundation. Registry component CSS and motion remain unchanged.
  Free animated-counter, checkbox and line-chart provide the other primitives.
  No registry internals, new dependency or binary settings were changed. Container queries
  switch to two columns below 640px; a ResizeObserver reduces chart height below 460px.
  Period selection stays in the shared overview control. Web-traffic lists and the preview's
  simulated Export action are omitted from this trading chart. Compare uses actual prior
  fixture observations and is disabled when a full previous period is unavailable.
- [MRR waterfall](https://uiarc.dev/components/blocks/mrr-waterfall): `equity-change.tsx` evolves
  the existing feature-owned waterfall into an opening/closing equity bridge. The public preview
  informs the headline, summary row, floating bars, mouse preview and contributor panel.
  Pro access was unavailable on 2026-10-12; no licensed source was accessed or reconstructed.
  Two contextual ratios replace the four repeated movement totals: period fees / gross realized
  gains, and unrealized change / positive net equity growth. Available ratios show only label
  and value; unavailable ratios include a reason. Their labels use the installed Arc Tooltip with its original registry appearance
  and opt-in click/tap toggling. There is no separate Popover surface. The period, ending-equity
  and ratio labels use `--text-sm`; ratio values remain `--text-lg` on mobile.
  Fees use the loss color in the bridge, details and portaled trade drawer.
  Installed free animated-counter, segmented-control and Motion tokens provide rolling totals,
  USD / % of start and transitions. Six stable bars show starting equity, gross realized gains,
  unrealized change, gross realized losses, fees paid within the period and ending equity. The
  order stays fixed even when the unrealized movement is negative. Units apply to the chart,
  right-hand totals/contributions, all relative to opening equity in
  percent mode. Endpoint rows show cash and
  open P&L. The shared highlight appears and glides only on mouse hover. Public-preview inspection on
  2026-10-12 confirmed full opacity at rest and 28% for non-hovered bars; the feature-owned
  implementation adopts that behavior, with faded inactive amounts. Click/tap pins, arrows/Home/End select, and
  leaving the chart restores selection, including when entering the contributor panel. Closed contributors open the existing drawer. A cropped
  axis retains its range for assistive technology, without a visible instructional caption.
  The owner's screenshot follow-up adds a bar-width sliding selection mark above captions,
  a year-qualified date range, a Hugeicons direction arrow and rolling percentage. The detail
  panel uses an inline marker/title/total header, count, rolling row amounts and proportional
  tracks. Five leading trades plus an expandable remainder keep the initial list compact;
  absolute-magnitude shares handle mixed-sign changes. This adapts the public preview and
  supplied screenshot with existing free components, not licensed implementation source.
  A hover correction forwards the Motion measurement ref through each contribution row so
  `popLayout` removes exiting rows from flow. A six-row viewport keeps the chart stationary
  when changing between movements with different contributor counts.
  Narrow charts abbreviate captions and hide unselected
  intermediate amount labels; exact values remain in controls, details and the accessible table.
  The panel stacks below an 800px container. Reduced motion updates immediately. Percentages
  are unavailable without positive opening equity. No dependencies, funding or transfers added.
- [Small multiples](https://uiarc.dev/components/blocks/small-multiples): `asset-performance.tsx` adapts the grid, synchronized
  crosshair, animated rescaling, FLIP sorting, total context line and flat-trend switch.
  Free Arc segmented-control, popover, checkbox, button and animated-counter are reused.
  The free `switch` was installed with `pnpm exec shadcn add @uiarc/switch` from `apps/web`;
  its Radix dependency is pinned to 1.3.8. Its local `outline: none` is removed so the shared
  keyboard focus ring remains visible. No other registry source changes.
  An asset picker enforces one to eight visible panels without inventing fixture records.
  Four columns become two below a 640px container, with 104/92/76px plots and 44px touch controls.
  The shared free Line chart’s step mode preserves closing dates and negative results. Independent scales are
  the default to make each asset's variations visible. The total's ghost line
  fits its own scale; the legend makes this explicit. Sorting and trend readouts use seven-day
  dollar P&L instead of misleading percentage growth from zero. A zero-net round trip is not
  dimmed as flat. Dimmed text uses foreground-based tokens to remain readable in both themes.
  Pointer hover, touch scrubbing and keyboard movement synchronize Arc crosshairs; an accessible
  table and live region provide equivalent readings. Existing trade-history actions remain.
  The portfolio hover follow-up reuses the waterfall's 28% inactive opacity across asset panels.
  The hovered chart and readings stay at 100%, including flat trends; leaving restores the
  flat-trend setting, which uses the same 28% opacity. Trade actions stay opaque, touch does not latch the effect, and reduced
  motion skips the opacity transition. This is a feature-owned adaptation of the existing grid.

The previews were interacted with through native Chrome (KPI expansion/dimension switch,
waterfall movement/period switch, small-multiple sort/scale). Public documentation for all ten
requested blocks was reviewed. No gated Pro source was read or copied. Forecast, retention,
journey and connected-scatter patterns were omitted because the daily trade fixture does not
support a useful corresponding question. The in-app browser timed out and native screenshots
were blank; reference interaction verification used the accessibility tree.
The Metrics dashboard follow-up also exercised metric tabs, Compare, the 7-day range and
the mobile preview through native Chrome. Arc MCP confirmed the Pro item remains gated and
the installed line-chart is a suitable free primitive; no new registry item was needed.
The Small multiples follow-up used the in-app browser's native accessibility controls to verify
Shared/Independent, Growth sorting, flat dimming and Home crosshair synchronization, plus visible
screenshots. DOM screenshot/CDP calls timed out; the native wrapper recovered the observed state.
Motion was additionally checked on the local implementation through frame samples.

- `blocks/login-centered`: `onRequestCode`, `onVerifyCode` and `onSignOut` connect the email
  code steps to the real API (the upstream simulation remains when they are omitted);
  `passkey` and `providers` hide passkeys and single sign-on until they exist; `productName`,
  `brand` and `initialAccount` brand the card and open it signed in; legal links render only when
  set; the mode switch is hidden once signed in; lucide icons are replaced by Hugeicons. Email
  validation uses `emailProblem` from `src/lib/email.ts`, the code expiry comes from the API's
  `expires_in_seconds`, and a reply to a request made before the person changed step is ignored.
- `blocks/login-centered`: `onPasswordSignIn` adds a password step that sign in opens on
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
- `command-palette` (the market search, `components/market-search`): `filters` renders controls under the search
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
- `notification-center`: the caller owns the list (`notifications` is no longer copied into
  state), so it updates while open; `onMarkAllRead` and `onClearRead` replace the per-item calls
  for the bulk actions; an item's `icon` replaces the tone's icon (a market's logo) and
  `preview` its fallback text; `side` and `align` place the panel; `emptyDescription` sets the
  empty list's text; `anchor` opens the panel beside an element (the account, whose menu opens
  it) instead of a bell of its own, returning focus to that element's button on close. The
  empty Unread view has no "View all updates" button; the All tab beside it does the same. The
  footer (the read count and Clear read) is gone: the toolbar holds Clear all read (All view
  only) beside Mark all read, each named by `aria-label` since narrow screens hide their text.
  An
  item's `sensitive` marks its text `data-sensitive`, blurred while streaming.
  Corners follow the 10px rule (the trigger, count, close, view switch, items and their
  actions).
- `user-menu`: an item's `detail` shows a short state at the row's end (an unread count, "Focus
  on") and joins the item's accessible name. While the panel animates out after a choice, its
  pointer handlers no longer move focus into it, which used to take focus from the panel the
  choice opened under the pointer (the collapsed sidebar's notifications and control center)
  and close it at once. Escape closes the open menu wherever focus is, even when another layer
  still closing (a popover's exit) claims the key first; before, an Escape that did not reach
  the menu left the phone's sheet open over the page. The email is marked `data-sensitive`
  (blurred while streaming) and has no `title`, whose tooltip would show it unblurred.
- `toast-stack`: the action and close buttons' pill corners became `--radius-control` and
  `--radius-small`. A toast's `icon` replaces its type's icon (an alert's shows its market's
  logo), and such a toast centers its copy and close on it.
- `select`: the menu's corner reads `--radius-control` instead of 2px more.
- `switch`: the track's corners read `--radius-control`.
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
- `hover-card`: a trigger can hold controls, such as an Alerts row with its Edit, Copy and
  Restart buttons. Pressing one puts the card away until the pointer leaves, a click on one
  does not open the card, and keyboard focus on one opens it as focus on the trigger does.
- `tooltip`: a compact dark bubble (`--surface-raised` with a thin light edge mixed from `--foreground`, `--foreground`
  text at `--text-xs`, `--radius-small` corners) is the default. The opt-in `appearance="arc"`
  restores upstream's inverted surface, `--text-sm`, `--radius-control` and 12px/16px padding,
  verified against the public registry on 2026-10-12. `openOnPress` lets explanatory triggers
  toggle that same tooltip on click/tap; other triggers retain press-to-dismiss behavior. Other props and the ref
  pass to the trigger, so a button with a tooltip can also open a menu (the Alerts toolbar's "..." button). Pressing
  the trigger, or a menu, popover or dialog opening from it (`aria-expanded`), hides the tooltip; it stays hidden while
  that layer is open and when focus returns from it, until the pointer enters the trigger again or Tab moves focus.
- `date-picker`: the calendar is a Radix popover (`@radix-ui/react-popover`) in a portal, placed
  under the field (or above it when there is no room), instead of a box positioned absolutely
  inside the field. A dialog's scrolling body no longer clips it, and Escape closes only the
  calendar, not the dialog around it. Radix closes it on a press or focus outside, replacing
  upstream's document listener and blur check; pressing the trigger still toggles it. Focus
  moves to the day from the popover's open hook, since the portal mounts after the open render.
- `time-picker`: the same change for its list of times, as wide as the field. Focus stays on the
  trigger, which drives the list from the keyboard, and the list centers on the chosen time
  from the popover's open hook as well as before paint. It takes `minTime` and `maxTime`
  ("HH:mm") and leaves out the times outside them.
- `time-picker`, `calendar`, `date-picker`, `lib/use-today.ts`: their own "HH:mm" and day helpers
  (`pad`, `toMinutes`, `startOfDay`, `monthStart`, `sameDay`, `dateKey`, `fromKey`) are replaced
  by the app's `lib/time.ts` (`clockTime`, `minutesOf`, `startOfDay`, `monthStart`, `sameDay`,
  `dayKey`, `fromDayKey`, `DAY_MS`), so pickers and forms count times and days one way. The
  calendar no longer re-exports `addDays`, `addMonths`, `sameDay` and `startOfDay`, which nothing
  imported.
- `tabs`, `alert`, `empty-state`, `chat-thread`, `user-menu`, `drawer`, `command-palette`, `dialog`, `dropdown-menu`, `mention-input`, `inline-edit`, `toast-stack`, `notification-center`, `select`, `date-picker`, `calendar`, `time-picker`: their `lucide-react` import now reads
  from `lib/icons.tsx`, which maps the same names to free Hugeicons (`Bell` is Hugeicons' `BellIcon`; `CheckCheck`,
  `CircleCheck`, `CircleDot` and `MessageCircle` were added for the notification center, `CalendarDays` for the date picker, `Clock3` for the time picker). `lucide-react` is not a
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
dependency. They keep their brand colors alongside the assistant, market direction and portfolio semantic
colors on the otherwise neutral theme. Other assets show a monogram.

### AI Elements

[AI Elements](https://elements.ai-sdk.dev) (Apache-2.0, Vercel) components adapted into
`src/components/ai-elements/`; see its README for the list and changes. The reasoning trigger
uses Hugeicons' `Brain03Icon`, `ChainOfThoughtHeader` takes an `icon` (the terminal passes
`FolderLibraryIcon`) and sizes to its label.

## Agent support

The Arc agent skill is vendored in `.claude/skills/arc/` (MIT) and the Arc MCP server is
declared in `.mcp.json`. The MCP server asks for an Arc account sign-in on first use; a free
account is enough. Never reconstruct Pro items.

## Portfolio semantic color (2026-10-11)

At the owner's request, existing Arc charts, counters and portfolio data now distinguish gains,
losses, fees, value and comparison with theme-aware tokens. The feature's CSS module maps
`--portfolio-gain/loss` to Arc success/danger, value to series 1 mixed with foreground, reference to series 2 mixed
with foreground for text contrast, and cost to the loss token (red), following the owner’s
2026-10-12 correction. The same
mapping covers the portaled trade drawer. `animated-counter` adds `--counter-color` with the
previous foreground default; unrelated counters keep their appearance. Sparkline uses its
existing `tone` prop, and Line chart its existing series `color` prop. No registry installation
or dependency is added. P&L colors are based on values; zero and missing results are neutral. At the owner’s
2026-10-12 request, Long/Short labels and exposure bars now use gain/loss tokens (green/red)
respectively, while P&L colors remain independent of trade direction. Existing signs, labels and dashed references remain.
