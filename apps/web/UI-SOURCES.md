# UI sources

Owner: Dexera maintainers | Reviewed: 2026-12-12

Dexera builds its interface from [Arc](https://uiarc.dev/) first. Another library is used only
when it has a specific pre-made component that Arc lacks. Icons come from the free
[Hugeicons](https://hugeicons.com/docs) set. Registry items are checked-in source; review a
registry item and its dependencies before installing it, and record it here.

## Arc (primary)

Watchlists (2026-11-28, refined 2026-11-29) reuse the installed free Arc `dropdown-menu`,
`inline-edit`, `dialog`, `input`, `button`, `tooltip`, `alert`, `badge`, `empty-state`,
`scroll-area` and Rare UI's `toast`, with Dexera's market search, `components/rows` (shared with
Alerts), `components/swap` and `components/loading`. Nothing was installed. The one Arc edit is
`dropdown-menu`: items are 44px tall with a coarse pointer, in every menu; with a mouse they are
unchanged. `select` and `sortable-data-table` are as they were before watchlists. Free Hugeicons
supply the icons. The star fills through CSS, as the free set has only its outline.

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
| `password-strength`     | `9921c50e8cd18778` | `password-strength/`               |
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
| `notification-center`   | `f0e63cd57d4a5db9` | `notification-center/`             |
| `select`                | `7c70286e13eb3932` | `select/`                          |
| `switch`                | `bc3b514941718cf6` | `switch/`                          |
| `date-picker`           | `aaff3c9e6cce6e44` | `date-picker/`                     |
| `calendar`              | `32e08f588540031c` | `calendar/`, `lib/use-today.ts`    |
| `time-picker`           | `1ead4f69820e5c33` | `time-picker/`                     |
| `color-picker`          | `546e651df3a4615e` | `color-picker/`                    |
| `text-morph`            | `13b71d8e9977f731` | `text-morph/`                      |
| `resizable-panels`      | `f4540fe73762ec09` | `resizable-panels/`                |
| `progress`              | `35c40452d0fb3204` | `progress/`                        |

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
`user-menu`. For alerts, `toast-stack` (removed on 2026-12-08 for Rare UI's `toast`, ADR 0021), `notification-center` and `select` (again, for the alert
form) were added on 2026-10-10 with `@radix-ui/react-select` 2.3.8 pinned and the
`lucide-react` the CLI added removed. The CLI stopped to ask about overwriting `avatar`, so
`notification-center`'s files and then `switch`'s (with `@radix-ui/react-switch` 1.2.6 pinned)
were written from their registry items. `date-picker` (with `calendar`, which it imports) and
`time-picker` were added on 2026-10-10 for the alert form's expiration; the `lucide-react` the CLI added was
removed, and `@radix-ui/react-popover` 1.2.0 was already pinned. `color-picker` and the
`text-morph` it imports were added on 2026-10-11 for chart colors, written from their registry
items (the CLI would have asked to overwrite the shared motion tokens); its `lucide-react`
dependency was not added and `motion` was already pinned. Arc's control center is Pro, so Dexera's
(`features/alerts/control-center.tsx`, with `session-dial.tsx`, `level-meter.tsx` and
`swap.tsx`) is rebuilt without its source from the live demo at
`uiarc.dev/components/control-center`: its published structure, styles and documented
keyboard and motion behavior were read from the page, and its animations sampled while
interacting, on 2026-10-10. Differences: corners stop at 10px instead of 30 and 22, the active
accents are the foreground rather than `--accent`, it uses `popover`, `switch` and `button`
from Arc and Hugeicons, the panel grows to hold a detail instead of having one fixed height,
there is no text size meter, Focus picks what a session is for (Session, Backtest, Research)
rather than a mode, the Notifications detail chooses kinds (alerts, chat mentions, delisted markets) rather than
channels, the third tile is Streaming, the volume icon deafens, and the details have no
notes or people footers.

`password-field` was installed on 2026-10-11 (with `login-centered` and `signup-form`, removed on
2026-12-11). The CLI-added `lucide-react` dependency was removed.

The sign-in pages were redesigned on 2026-12-11 ([ADR 0025](../../docs/decisions/0025-session-redirects.md)).
The `login-centered` and `signup-form` blocks were deleted: their passkey, single sign-on and
signed-in states are gone, and the flow (`features/auth`) composes Arc's `input`, `button`,
`password-field`, `segmented-control`, `alert`, `otp-input` and `text-shimmer` directly, with
Dexera's `components/code-entry` (the code and its draining resend ring, shared with settings) and
`components/new-password`. Arc's free `password-strength` was installed for it with
`pnpm exec shadcn add @uiarc/password-strength`; the CLI asked to overwrite the shared motion
tokens and was told no, and it added no dependency. Arc's free `sign-in` block was read and not
used: it simulates codes and centers on passkeys and single sign-on. No other registry was needed.

`resizable-panels` was added on 2026-11-30 for the sidebar and the terminal (changes below). The CLI
stopped to ask about overwriting the shared motion tokens, so its two files were written from the
registry item; the `lucide-react` dependency the CLI had added was removed.

`progress` was added on 2026-12-01 for reading a wallet's history. The shared motion tokens were kept,
its check is Hugeicons' and the `lucide-react` the CLI added was removed. The connect dialog composes
`alert`, `button`, `dialog` and `progress`, and the wallet rows `dropdown-menu` and `inline-edit`; its
wallet list and account choice are Dexera's own. Arc's wallet items are Pro and were not used or
rebuilt. Its states (asking, cancelled, locked, not installed, signing as its own step) follow what
RainbowKit and ConnectKit say in their published texts, and rotki's question before deleting.

The settings page composes the installed `avatar`, `button`, `dropdown-menu`, `inline-edit`,
`otp-input`, `password-field`, `password-strength`, `switch`, `tooltip`
and Rare UI's `toast`. The password row says in its hint how the person signs in and opens a
`SettingsFold` with the form: the current password, or in its place an emailed code behind a text
button that settles in place without moving the new password, and the one filled button saves. Blocked people show only once someone is blocked. The pen on the
picture, the round icon actions and the rows (`components/settings-list`) are Dexera's own, the rows
after the layout in Arc's free settings example; the Pro `settings-page` and `security-settings`
blocks were not used or rebuilt.

Install more items with `pnpm exec shadcn add @uiarc/<id>` from `apps/web`, then format.
Components use CSS modules and the semantic tokens from `foundation.css`, which the root layout
imports once. Dexera's own components and pages follow the same pattern; there is no Tailwind. `src/app/theme.css` sets Dexera's black and white values on those tokens.
Geist and Inter load from the `@fontsource-variable` packages, so builds fetch no remote fonts.

### Deliberate changes

Closed trade stats added the free `donut-chart` on 2026-10-17 with
`pnpm exec shadcn add @uiarc/donut-chart` from `apps/web` (registry response SHA-256:
`7f5c311af1d74c30af6bac9336f82b35b075a11375106d431daa7a53b49b8d6a`).
The feature uses the native 208px ring, 24px thickness, animated center and synchronized
legend with `legendAction="select"`. Clicking pins a category without removing it from the
denominator; `groupBelow={0}` prevents grouping. The existing `animated-counter` presents
summary metrics separately. Deliberate changes to the free component: retain zero-valued
categories in the native legend (including all-zero datasets), while their arcs stay empty;
negative values remain excluded. Legend rows use 44px touch targets and the shared control
radius token. The rest of the source is only formatted with Biome.
No Pro code is used. Shared motion files were preserved by the installer.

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
  `yAxisSide` defaults to right; Portfolio opts into a left 48px value gutter without
  changing pointer/plot coordinates. A `renderTooltip(datum, index)` slot retains the measured
  gliding container and lets Performance supply its compact daily readout.
  Feature CSS uses compact Arc 12/16/12px tokens at every width; the custom tooltip has
  8px vertical and 12px horizontal padding.
  A series-level `curve` overrides the chart default for paths, cursor dots and morphs:
  asset P&L stays stepped while its violet context uses bounded monotone smoothing.
  These optional extensions preserve the defaults of other consumers.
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

Each change is marked with a `Dexera:` comment in the source, except two kinds recorded here
instead: the removed custom property casts below, which `src/types/css-custom-properties.d.ts`
stands for, and corners moved onto the radius tokens, recorded in the "Corners stop at 10px"
entry or in the component's own (`switch`, `select`, `mention-input`,
`notification-center`).

- Every component: styles that set CSS custom properties (`"--i"`, `"--index"`, `"--picker-color"`)
  no longer cast to `CSSProperties`; `src/types/css-custom-properties.d.ts` types `--*` keys for
  the whole app. Upstream's casts compiled the same, so a fresh install may bring them back
  harmlessly. This covers `calendar`, `color-picker`, `dropdown-menu`, `notification-center`,
  `skeleton`, `user-menu` and rare's `delete-button`.

- `password-strength`: free Hugeicons (`ViewIcon`, `ViewOffSlashIcon`) replace the drawn eye whose
  slash animated; they swap with a short blur and scale instead, instantly with reduced motion.
- `otp-input`: the first slot accepts a whole code (`maxLength` is the code's length there), so
  one-time-code autofill and a typed burst spread across the slots instead of being cut to a digit.
- `password-field`: free Hugeicons replace the drawn eye; `error` associates inline errors
  with the input. The reveal button is a 44px target, respects disabled state, and uses the
  shared focus rules. The password reveal animation changes opacity only.

The auth page's composition references the public
[immersive preview](https://uiarc.dev/components/blocks/login?variant=login-immersive):
full-bleed photography, a centered glass card and quiet page chrome. Its Pro source is not
installed or reconstructed. `public/media/auth-mountains.webp` is an original monochrome
landscape generated with the built-in Imagegen tool on 2026-10-11, encoded as a 77,622-byte
WebP (1672 × 941). It is served locally, preloaded and decorative; authentication works if
it fails to load. The prompt and verification evidence are in the
[redesign plan](../../docs/plans/completed/auth-page-redesign.md).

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
  panel retains four interactive value tabs, a sliding underline and a single chart. The owner's clarification on 2026-10-12 excludes Performance from the switch to
  [Segmented control](https://uiarc.dev/components/segmented-control). Arc MCP confirmed the
  installed free component's controlled API, shared selection pill, roving buttons and
  keyboard/overflow behavior. The six other view selectors reuse it. A feature-owned
  `view-controls.module.css` class restores Arc foundation's 1.125rem control radius, which
  Portfolio's 10px token had overridden; selection radii remain derived by Arc itself. A live
  reference comparison then identified the inherited 44px button height (52px overall) and
  Dexera's darker surfaces as remaining differences. The scoped class now restores Arc's
  36px button / 44px overall height and neutral dark surface, muted surface, foreground and
  border tokens from foundation. Registry component CSS and motion remain unchanged.
  Free animated-counter and line-chart provide the other primitives.
  Segmented-control internals, dependencies and binary settings are unchanged. Container queries
  switch to two columns below 640px; a ResizeObserver reduces chart height below 460px.
  Period selection stays in the shared overview control. Web-traffic lists and the preview's
  simulated Export action are omitted from this trading chart.
- [MRR waterfall](https://uiarc.dev/components/blocks/mrr-waterfall): `equity-change.tsx` evolves
  the existing feature-owned waterfall into an opening/closing equity bridge. The public preview
  informs the headline, summary row, floating bars, mouse preview and contributor panel.
  Pro access was unavailable on 2026-10-12; no licensed source was accessed or reconstructed.
  One contextual ratio replaces the four repeated movement totals: period fees / gross realized
  gains. Its label uses the installed Arc Tooltip with its chart appearance
  and opt-in click/tap toggling. There is no separate Popover surface. The period, ending-equity
  and ratio labels use `--text-sm`; ratio values remain `--text-lg` on mobile.
  Fees use the loss color in the bridge, details and portaled trade drawer.
  Installed free animated-counter, segmented-control and Motion tokens provide rolling totals,
  USD / % of start and transitions. Eight stable bars run from starting to ending equity through
  what moved it, in one order. Units apply to the chart and right-hand totals/contributions, all
  relative to opening equity in percent mode. The shared highlight appears and glides only on mouse hover. Public-preview inspection on
  2026-10-12 confirmed full opacity at rest and 28% for non-hovered bars; the feature-owned
  implementation adopts that behavior, with faded inactive amounts. Click/tap pins, arrows/Home/End select, and
  leaving the chart restores selection, including when entering the contributor panel. Closed contributors open the existing drawer. A cropped
  axis retains its range for assistive technology, without a visible instructional caption.
  The owner's screenshot follow-up adds a bar-width sliding selection mark above captions,
  a year-qualified date range, a Hugeicons direction arrow and rolling percentage. The detail
  panel uses an inline marker/title/total header, count, rolling row amounts and proportional
  tracks. Five leading trades plus an expandable remainder keep the initial list compact;
  long trade IDs ellipsize on a single detail line while preserving the Long/Short label,
  full text and drawer access.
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
  Free Arc segmented-control, button and animated-counter are reused.
  The free `switch` was installed with `pnpm exec shadcn add @uiarc/switch` from `apps/web`;
  its Radix dependency is pinned to 1.3.8. Its local `outline: none` is removed so the shared
  keyboard focus ring remains visible. No other registry source changes.
  The former asset picker is removed. Membership ranks closed-trade frequency in the current
  window, includes at most eight assets, breaks ties alphabetically and excludes untraded
  assets. An empty selection uses Arc Empty state. Display sorting is independent.
  Four columns become two below a 640px container, with 104/92/76px plots and 44px touch controls.
  The shared free Line chart’s step mode preserves closing dates and negative results. Independent scales are
  the default to make each asset's variations visible. The total's ghost line
  fits its own scale; the legend makes this explicit. Sorting and trend readouts compare net
  results across complete adjacent windows, dividing by the magnitude of the previous result.
  Zero or missing references are unavailable and sort last. Flat examines the entire window;
  a zero-net round trip is not dimmed as flat. Flat is a plain horizontal mark and label.
  The cursor shows a one-based x of y observation count instead of UTC. Dimmed text uses foreground-based tokens to remain readable in both themes.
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

- `input`: `hideLabel` keeps the label for assistive technology but hides it
  visually.
- `command-palette` (the market search, `components/market-search`): `filters` renders controls under the search
  row, `rank` orders a search's results best first within and between groups (`rank.ts`),
  `CommandItem.trailing` adds content at the row's end, `CommandItem.keywords` is read only
  (an indicator's constant list passes as is), `resultsLabel`, `emptyTitle` and
  `emptyDescription` replace the command wording, and `className` with the
  `--command-row-height`, `--command-icon-size`, `--command-label-width` and
  `--command-results-height` variables sizes rows and the list. `CommandItem.action` puts a
  control (the room search's delete button) at the row's end: each row is now a `div` holding
  its option button and the action beside it, since a button cannot contain another, and
  `--command-action-width` reserves its space. `resetOnSelect={false}` keeps the query and
  results after a pick, for a palette that closes on select (`components/command-dialog`), so it
  does not show the cleared list as it leaves. The search row drops upstream's `⌘ K` hint, and
  `CommandItem.shortcut` with its row hint is removed (nothing set it): every palette here is a
  dialog that focuses its field on open, and the app's search shortcut (`SEARCH_KEY` and
  `isShortcut` in `lib/shortcut.ts`) still focuses it. The results scroll in a `scroll-area`
  whose viewport caps them at `--command-results-height`, and the list's frame follows that
  viewport's height. A description its row cuts short shows in full in a tooltip on hover (Arc
  `tooltip`, only while the text is clipped). When the row holding focus leaves the results
  (its action deleted it), focus returns to the search field. Upstream's stylesheet left a
  bare `.activeResult` selector that disabled the empty state's styles; it is removed.
- `dialog`, `drawer`: the dialog's content and the drawer's body scroll in a `scroll-area`
  (out of the tab order) instead of their own `overflow: auto`, so their bar is the app's.
- `dialog`: `flush` drops the body padding for content with its own, such as the palette.
- `dialog`, `drawer`: the content sets `aria-modal="true"`, which Radix leaves to `aria-hidden`
  on the rest of the page, so a shortcut can tell an open modal from a popover (also a
  `dialog`): Cmd K opens the market search over a popover, not over a modal.
- `foundation.css`, `checkbox`: `--checkbox-size` (the square, 18px, which the checkbox now reads)
  and `--checkbox-inset` (how far the square sits in from its control-height hit area) let a
  layout line the square up with other fields, as the chart's settings and the room form do.
- `button`: `focusableWhenDisabled` keeps a `disabled` button focusable, off through
  `aria-disabled` and `data-disabled` (styled as `:disabled`) with presses swallowed, as loading
  already does, so a tooltip saying why it is off still reaches the keyboard (the chart's
  Indicators button at the limit).
- Corners stop at 10px. `theme.css` sets `--radius-control`, `--radius-panel` and
  `--radius-surface` to 10px and adds `--radius-small` (6px). Pill radii on elements that are
  not circles became `--radius-control` (buttons, the chat composer, suggestions, the user menu
  trigger, icon buttons) or `--radius-small` (badges, reactions, citation markers), and fixed
  radii above 10px in `chat-thread`, `drawer` and `color-picker` (its trigger, icon buttons,
  saturation area and fields, and the opening clip's corner, which grows from
  `--radius-control` to `--radius-panel`) read the tokens. Circles (avatars, logos, status
  dots, spinners) and thin handles keep `--radius-pill`.
- `chat-thread`: `ChatComposer`'s `held` turns sending off for now while the text stays editable.
- `inline-edit`: `failureReason` may return nodes, for a countdown.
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
  the last message), the handle's `insertText` inserts at the caret (Mention), `replaceRange`
  replaces a character range while keeping caret and focus, `openSuggestions` types a trigger
  so its list opens (the toolbar's `#` and `$` buttons), `mentionRange` turns a range into a
  whole mention (a token named in passing becomes its market ping), and `TypingDots` is
  exported for the typing indicator. `channels` and `markets` turn on `#` and `$` suggestions
  as `people` does `@`, and the sent draft carries its `mentions` with offsets in the trimmed
  text, so channel pings can be stored by id.
- `mention-input`: `bare` drops the field's border and background for a field inside another
  box, and the `--mention-input-padding` and `--mention-input-line-height` variables set its
  metrics; `onKeyDown` runs for keys the open suggestions do not take, before its own; the
  handle's `mention` inserts a person as a whole mention at the caret, `replaceRange` replaces
  a character range while preserving surrounding `@` mentions and the caret's relative position,
  and `mentionRange` replaces one with a whole mention. A `market` kind suggests markets after
  `$` (`markets`, each with a logo, a tag such as "Perp", its asset name and words that find it),
  its query starting with a letter so prices such as `$94,250` never open the list. Tokens are
  drawn like the assistant's attachment chips: each kind's hue (`--mention-person-hue`,
  `--mention-channel-hue`, `--mention-market-hue`) tints the fill and outlines it, and an item's
  `tokenIcon` stands in for the token's symbol (a picture, a hash or lock, a market logo).
  The textarea spells such a token one character for one, so offsets match the value: the
  symbol as a rare glyph about 1em wide that never breaks from the name (U+2B1A, U+2B60,
  U+2B62), drawn transparent under the icon; the name's spaces and hyphens as non-breaking ones;
  a space beside it as an en space the outline reaches into. Input, cut and copy turn them back,
  so the value keeps `@name`, and the caret stays put when React rewrites the field. A channel's `icon` replaces the hash in the
  list (a lock for a private room), and
  a channel query may run to four words, since room names have spaces. The popover's 18px and
  the options' 12px corners read `--radius-panel` and `--radius-control`.
- `inline-edit`: `editing` and `onEditingChange` open and close the field from outside (an Edit
  action) and report every change; `clickToEdit={false}` keeps the text plain and selectable
  until then, with no pencil or hover tint; `render` draws the text at rest (mentions set apart,
  "(edited)"); `actions="hint"` replaces the side buttons with a full-width muted field and
  "Escape to cancel · Enter to save" under it, as in Discord. `--inline-edit-ink` and
  `--inline-edit-leading` set the body variant's color and line height. `failureReason` turns
  what `onSave` rejected with into the failure message, in place of quoting the draft.
  `leaving="keep"` leaves the field open when focus moves away, where the default saves;
  `brief` shows a failure's reason alone; `autoCapitalize` passes through. `--inline-edit-pencil` (opacity) keeps the pencil in sight and
  `--inline-edit-action` sizes the actions, as for touch. Side icons opt out of the base
  `max-width`, which shrank them to nothing. Its
  actions share one
  `keepFocus` pointer handler. `lib/icons.tsx` adds `CircleAlert` and `Pencil` for it.
- `chat-thread`: `ChatComposer`'s `people` makes `mention-input` its plain text box, with
  `mention` on the handle (`insertText` types through it). `onSend` returning `false` refuses
  the draft, which stays in the box; `ChatThread` no longer passes its `onSend` promise to the
  composer, which never read it.
- `notification-center`: the list scrolls in a `scroll-area` with the app's bar, where upstream
  hid its scrollbar. The caller owns the list (`notifications` is no longer copied into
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
- `select`: the menu's corner reads `--radius-control` instead of 2px more. `options` is read only, so a
  caller passes a constant list (such as a chart option's choices) without copying it.
- `switch`: the track's corners read `--radius-control`.
- `popover`: `PopoverAnchor` (Radix's `Popover.Anchor`) anchors the panel to an element that is
  not its trigger, such as the message toolbar whose button opens the reaction picker.
- `scroll-area`: the app's one scrollbar, so every scrolling surface uses it. It has one size: a
  3px thumb (5px under the pointer) in a 9px hit area, where upstream drew 5px and 7px in 11px.
  `scrollbars="none"` draws no scrollbars; the area still scrolls and keeps its edge fades (the
  AI Elements suggestions' `scroll` layout). `focusable={false}` keeps the viewport out of the
  tab order for content whose own controls take focus (so a dialog's first focus skips it), and
  `layoutScroll` makes the viewport, now a `motion.div`, Motion's scroll container for layout
  animations inside it (the palette's gliding rows). The viewport carries
  `data-slot="scroll-area-viewport"`, so tests reach the element that scrolls.
- `dropdown-menu`: `trigger` replaces the labelled trigger with your own button (then `label`
  names the menu), `side`, `align` and `disabled` place and turn off the menu, and an item with
  `checked` becomes a `menuitemcheckbox` with a check at its end. The highlight follows
  checkbox items too. `onCloseAutoFocus` lets a pick send focus elsewhere instead of the
  trigger, such as back to the text it changed, and `onOpenChange` tells when it opens and closes,
  so a message keeps its toolbar while its menu is open. A menu `value` makes its items one choice, Radix
  radio items (`menuitemradio`) in a group with the item whose `value` (or label) matches
  checked, ending in the same check as a `checked` item (the chart's tool categories). A pick
  closes the menu in the same update as its change, and the menu keeps the items and value it
  showed while open until its exit ends, so a check does not move as it fades.
- `hover-card`: a trigger can hold controls, such as an Alerts row with its Edit, Copy and
  Restart buttons. Pressing one puts the card away until the pointer leaves, a click on one
  does not open the card, and keyboard focus on one opens it as focus on the trigger does.
- `tooltip`: a compact dark bubble (`--surface-raised` with a thin light edge mixed from `--foreground`, `--foreground`
  text at `--text-xs`, `--radius-small` corners) is the default. The opt-in `appearance="arc"`
  restores upstream's inverted surface, `--text-sm`, `--radius-control` and 12px/16px padding,
  verified against the public registry on 2026-10-12. Explanatory triggers can opt into
  `appearance="chart"` to match Performance's surface, border, shadow, 10px corners and
  8px/12px padding in either theme. The chart variant keeps 14px text and foreground color.
  `openOnPress` lets explanatory triggers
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
  ("HH:mm") and leaves out the times outside them. The list scrolls in a thin `scroll-area`
  inside the menu's frame.
- `time-picker`, `calendar`, `date-picker`, `lib/use-today.ts`: their own "HH:mm" and day helpers
  (`pad`, `toMinutes`, `startOfDay`, `monthStart`, `sameDay`, `dateKey`, `fromKey`) are replaced
  by the app's `lib/time.ts` (`clockTime`, `minutesOf`, `startOfDay`, `monthStart`, `sameDay`,
  `dayKey`, `fromDayKey`, `DAY_MS`), so pickers and forms count times and days one way. The
  calendar no longer re-exports `addDays`, `addMonths`, `sameDay` and `startOfDay`, which nothing
  imported.
- `color-picker`: `inline` shows the panel in place and always open, without its swatch trigger, for a layer of the
  host's own such as a popover; Done calls `onDone`, and the host's surface replaces the panel's. The chart's drawing
  toolbar uses it. The contrast readout ("Aa 4.19:1 against background") and the `background`
  prop that fed it are removed: a ratio against the background says nothing useful about a line on a chart. Hygiene: clamping to 0 to 1 (`fraction`) is built on the
  app's `clamp` (`lib/scale.ts`), a lifted and a cancelled pointer share one `release`, and the trigger and the
  panel's head share one `ColorLabel` (chip, name and hex) instead of repeating its markup. `isEditingColor(target)` tells a host whose layer closes on Escape that the
  person is editing a typed value (the input carries `data-color-draft`), so the drawing toolbar's
  popover leaves that Escape to the picker, which drops what was typed, as upstream does.
- `text-morph`: taking a new width at once (a label under reduced motion, or a resize) is one `snapWidth` instead of
  two copies of the same three steps.
- `floating-button-group`: side tooltips (a vertical group's) are the app's `tooltip` instead of the group's own
  larger inverted bubble, so the chart toolbox's tips match every other tip. An action's optional `adornment` is a
  small control at the button's end (see Charting). `leading` puts content at the tray's start, outside the buttons' keyboard order,
  which the drawing toolbar uses for its drag grip, so the bar is the group's own small floating
  tray rather than a copy of it. `expanded` marks an action that opens a panel (the drawing toolbar's
  Color and settings, a message's reaction picker): `aria-haspopup` and `aria-expanded` instead
  of a toggle's `aria-pressed`, which also keeps its tooltip away while the panel is open, with
  the pressed tint meanwhile. A tip's shortcut hint reads `--text-muted`: upstream mixed it for Arc's
  inverted bubble, which on the app's dark tooltip left it about 2.4:1.
- `tabs`: the panel's height morph animates a plain number and writes the height itself. Upstream
  animated the panel node, which left `height` among its `motion.div`'s values, so any later
  render of a panel whose content changed height (the Intelligence Markets cards, after a filter)
  wrote the stale height back and clipped the panel.
- `tabs`, `alert`, `empty-state`, `chat-thread`, `user-menu`, `drawer`, `command-palette`, `dialog`, `dropdown-menu`, `mention-input`, `inline-edit`, `notification-center`, `select`, `date-picker`, `calendar`, `time-picker`, `color-picker`: their `lucide-react` import now reads
  from `lib/icons.tsx`, which maps the same names to free Hugeicons (`Bell` is Hugeicons' `BellIcon`; `CheckCheck`,
  `CircleCheck`, `CircleDot` and `MessageCircle` were added for the notification center, `CalendarDays` for the date picker, `Clock3` for the time picker, `Pipette` for the color picker). `lucide-react` is not a
  dependency.

## dnd-kit (moving Intelligence's cards)

`@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0 and `@dnd-kit/utilities` 3.2.2 (MIT), pinned,
added on 2026-12-11 for the Intelligence overview's cards (`features/intelligence/overview.tsx`).
Dragging cards of different sizes in a grid, by pointer and keyboard, with screen reader
announcements, is what it is built for, and a hand-rolled version would have to rebuild its
collision detection, auto scroll, keyboard sensor and live region. `@dnd-kit/react` was not used,
as it is still 0.x. Arc's free `reorderable-list` was read and not used: it is a vertical list,
and the cards needed a two-dimensional grid with spans. The cards are Dexera's own CSS module on
Arc tokens, with Arc's `dropdown-menu` and `tooltip`. Changes from dnd-kit's defaults:
a pointer must move 4px before a drag starts, so a click on a card's title still opens it; the
sortable strategy moves nothing and its layout animation is off, as the CSS grid reflows from a
preview order and Dexera's own `use-flip.ts` glides every card (on moves, resizes, hides, adds
and resets, with the Web Animations API, eased by Arc's `standard` curve); the announcements and
instructions are Dexera's words; no drop animation or glide under reduced motion; and
`DndContext` gets a `useId` id so the server's and browser's ids match. Touch screens get no drag:
a card's menu moves and resizes it. The last card's plus opens Arc's `dropdown-menu` of hidden
modules, each with its icon.

## Hugeicons (icons)

`@hugeicons/react` with `@hugeicons/core-free-icons` (MIT, stroke rounded style). Render icons
with `<HugeiconsIcon icon={Mail01Icon} size={16} strokeWidth={1.75} />`. Do not add
`lucide-react` or another icon set; replace icons in newly installed registry items.

## Charting

The terminal chart is Dexera's own canvas code in `src/components/chart/`
([ADR 0010](../../docs/decisions/0010-own-chart.md)); no charting library or registry source is
involved. Its toolbox and view switch are Arc's `floating-button-group` (vertical and icon only
for the tools, with `pressed` for the active one; the `floating` small group, dragged by a grip
in its `leading` slot, for the clicked drawing's actions). The chart uses every one of the
group's Dexera changes (see Deliberate changes): the app's tooltips on every side (the toolbox's
on the right, the drawing toolbar's below) with their muted shortcut hints (Cursor's Esc, Undo's
Cmd/Ctrl Z), `leading` for the grip, `expanded` for the drawing toolbar's Color and settings, and
`adornment`, a small control at the button's end shown on hover, keyboard focus, an open menu or
a touch screen, for the arrow that opens a category's Arc `dropdown-menu` of tools. The arrow is its own Tab stop
after its button, outside the group's arrow-key order, so a keyboard reaches the menu without the group's keys changing meaning.
The indicator picker is Arc's `command-palette` in a `dialog`, through `components/command-dialog`
as the market and room searches.
Indicator and drawing settings are an Arc `popover` (anchored with `PopoverAnchor` for the
drawing toolbar) holding a form of Arc `input`, `select` and `checkbox` built from each plugin's
options; the drawing toolbar's color shows Arc's `color-picker` `inline` in that same popover
(it holds one panel at a time, the color or the settings), the only place colors are picked for
now. Indicators, Auto and the way to the latest price are Arc `button`s in `tooltip`s. All are used through their props. Tool, view and indicator icons
are free Hugeicons. TradingView Lightweight Charts 5.2.1, which drew the chart
before ([ADR 0007](../../docs/decisions/0007-interim-chart-library.md)), was removed on 2026-10-11
with its attribution logo.

## Other registries

beUI's button was removed on 2026-10-09 with Tailwind
([ADR 0004](../../docs/decisions/0004-ui-library.md)). Before adding an item from another
registry, inspect it and its dependencies, port Tailwind classes to a CSS module on Arc's tokens,
and record its source, hash and changes here.

### Rare UI

[Rare UI](https://rareui.com) items ported into `src/components/rare/`: first, on 2026-10-09
from `github.com/swamimalode07/rare-ui` at `b4de46efe4eb`, ones that Arc has no equivalent for;
since 2026-12-08, from `93fd24e62ac8` (the same source as the `rareui.com/r/<id>.json` registry
items, which a bot check keeps from scripts), the places where
[ADR 0021](../../docs/decisions/0021-rare-ui.md) prefers Rare UI over Arc. Licence: MIT
with the Commons Clause and an attribution condition (`src/components/rare/LICENSE`). Using them
in the product is allowed; selling or redistributing the components themselves is not, each file
keeps the copyright header, and a visible link to rareui.com must stay where people can find it
(the README credits it).

| Item                 | SHA-256 (first 16) | Used for                                                |
| -------------------- | ------------------ | ------------------------------------------------------- |
| `bounce-sidebar`     | `400b6a99bd14ace0` | Dashboard sidebar sections, Intelligence's section rail |
| `animated-counter`   | `bb51e7568bd1254f` | Terminal price, change and 24h range                    |
| `gooey-nav`          | `4594f1d5cc88121a` | Tool panel tabs, market type filter                     |
| `delete-button`      | `04fb156b78724760` | Deleting a chat room or message                         |
| `toast`              | `722a38460cf914b0` | Every toast, through `components/toast`                 |
| `ai-status`          | `58d1a6ac343bc0d5` | Era's status line above each reply                      |
| `web-search`         | `76c3f8f633b6f764` | Era's evidence panel and `[n]` citation chips           |
| `streaming-response` | `be351000be186e60` | Era's answer text, copy and retry                       |

Changes: Tailwind classes became CSS modules on Arc tokens and colors come from tokens.
`gooey-nav` has tab semantics (`role="tablist"`, roving focus,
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
bloub replaced it. `hook-sidebar` (`8082e8ebdbd2a34f`) drew the sidebar's sections from
2026-10-09 until `bounce-sidebar` replaced it on 2026-12-08 (ADR 0021).

`toast` (2026-12-08) replaced Arc's `toast-stack`. It runs on Sonner 2.0.8 and figma-squircle
1.1.0, pinned, its only new dependencies; `scripts/check-architecture.mjs` lets only
`components/rare/toast` import `sonner`, and only `components/toast` import it, so features call
`showToast`, `dismissToast` or `useOutcome`. Changes: the card's corner is `--radius-panel`
(10px) and the tile's `--radius-small` (6px), upstream's 21px and 11px being past Dexera's 10px
limit, with an 8px inset and a 32px tile. The status tiles read `--success`, `--danger` and
`--warning` with `--background` ink, information is `--foreground` (the neutral theme has no
blue) and loading `--surface-muted`. A toast's `icon` (an alert's market logo) takes the tile's
place on `--surface-muted`. The card's shadow is `--shadow-floating` on an unclipped layer behind
the squircle, instead of hard-coded drop-shadows, and its hairline is `--border`. Titles are
weight 500, not 600, as Arc keeps to regular and medium. The action is 44px tall on touch
screens. Focus rings come from Arc's shared `:focus-visible` rule. `showToast` keeps
`toast-stack`'s lifetimes: six seconds, warnings and errors 1.6 times longer, loading until
updated. Sonner pauses timers on hover and while the tab is hidden, fans the stack out on hover
or focus, dismisses on a swipe, focuses the stack on Alt+T and drops its transitions under
reduced motion. Upstream's `toast.promise` is not ported, as nothing waits on one.

`bounce-sidebar` (2026-12-08) is the dashboard's sections, in the sidebar, the collapsed rail and
the phone drawer. Changes: items are Next links with an icon, the current one set by the caller's
`activeIndex` (-1 hides the dot) and marked `aria-current="page"`; the component is generic over
its items, so `onNavigate` and `wrapLink` get the caller's own item back; `onNavigate` runs on a
click with the event and the item (the drawer closes; Intelligence's rail stays in the page and
pushes the address itself, with `prefetch` off for those in-page links), `iconOnly` keeps only the icons and leaves the labels to assistive
technology for the collapsed rail, and `wrapLink` lets the shell put a tooltip on each. Upstream's
headings and its buttons without links are not ported, as nothing uses them. The dot is
`--foreground` instead of orange and sits beside the list in its own box, not inside the `ul`. It
snaps without a hop to the current row when the rows' layout changes (a font loading, the rail
collapsing, the sidebar resizing), and under reduced motion it moves without the arc. Rows are
36px, 44px on touch screens and in the rail, and labels are weight 500 in `--text-secondary`,
`--foreground` when current or hovered.

`ai-status`, `web-search` and `streaming-response` (2026-12-08) are Era's working states, replacing
AI Elements' `chain-of-thought` and `message`. `ai-status` measures its width with a
`ResizeObserver` instead of `react-use-measure`, is typed by its state names so a misnamed state
fails to compile, takes custom `states` (the terminal adds stopped, declined and refused, with
Hugeicons), and its shimmer and error glyph read `--text-muted`, `--foreground` and `--danger`.
It keeps the time a run ended with (2026-12-09): its interval stops only after the finished state
has painted, and a tick in between turned "Answered in 7s" into "8s".
`web-search` takes Dexera's sources (`title`, `site`, an optional `url` that becomes a link only
for http(s) addresses, a snippet and an icon); the grid is two columns, four from 520px of
container width; the citation chip's preview is portaled to the body and kept inside the window,
opens on hover, keyboard focus or a first tap (a second tap follows a link) and closes on Escape or
scroll. `WebSearchAnswer` is not ported. `streaming-response` keeps the word reveal (WAAPI blur and
opacity, skipped under reduced motion) and the light markdown, draws `[n]` markers through a `cite`
prop, and keeps only a markdown link's text, as replies are untrusted. Headings are medium-weight
paragraphs, the feedback thumbs are dropped (no backend), and copy and retry use Hugeicons with the
caller's labels. Hover handlers are stable so the preview's placement effect runs once per opening.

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

Logos in `public/assets/markets/` come from [web3icons](https://github.com/0xa3k5/web3icons)
(`@web3icons/core` 4.0.58, MIT, notice in `public/assets/markets-LICENSE.txt`). The package is not a
dependency. `scripts/market-logos.json` lists each logo's source, project and markets. They keep
their brand colors on the otherwise neutral theme. Other markets show the venue's logo through our
server, or letters ([ADR 0015](../../docs/decisions/0015-market-logos.md)).

To add one: list it in `market-logos.json`, with a spot market's token id. Run
`node scripts/market-logos.mjs --write`, which checks the package's integrity, rebuilds each SVG
through the API's allowlist and writes the files and the lookup. Then run `--audit`, which compares
live prices and token ids, and compare the drawing with the venue's own. Leave out what you cannot confirm.

### AI Elements

[AI Elements](https://elements.ai-sdk.dev) (Apache-2.0, Vercel) components adapted into
`src/components/ai-elements/`; see its README for the list and changes. The reasoning trigger
uses Hugeicons' `Brain03Icon`.

## Agent support

The Arc agent skill is vendored in `.claude/skills/arc/` (MIT) and the Arc MCP server is
declared in `.mcp.json`. The MCP server asks for an Arc account sign-in on first use; a free
account is enough. Never reconstruct Pro items.

## Portfolio daily workflow (2026-10-18)

The portfolio reuses its installed free Arc segmented control, line chart, donut chart,
animated counters, sortable data table, input and drawer. No registry item or dependency was
added. Arc's current segmented-control documentation was reviewed for the shared period
selector. Feature-owned native section anchors form the persistent navigation: these scroll
to existing content rather than swapping panels, so they are not tabs or a second view selector.

Deliberate composition changes: full-width Performance; current positions and exposure before
historical analysis; a compact responsive layout around the unchanged donut and counters;
sticky period, snapshot range/time and recovery state; anchor offsets measured from the toolbar;
and asset drill-down that reveals and focuses history. Existing chart rendering, financial
colors, semantic tokens and Arc control geometry are preserved.

Trade history reuses the installed Arc buttons to page through matching closed positions.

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

### Resizable panels (2026-11-30)

Additions to `resizable-panels`, each marked `Dexera` in its source:

- `fixed` panes hold a width in px while the group resizes. Shares would widen the sidebar with the
  window, and the server cannot turn a saved width into a share without knowing the window's.
  `restoreSizes` keeps the chosen width through collapsing and a window too small for it.
- `resetSize` is what a double-click returns to, as `defaultSize` is the saved layout.
- `collapsedSize` leaves a strip for the restore tab, or a rail whose content stays usable with
  `keepContent`. The collapse shows during the drag, and hidden content keeps its width, so nothing
  in it reflows or loses its place.
- A pane leaves room for the fixed panes after it until they are parsed, as a browser may paint a
  page that is still arriving.
- `onLayoutChange` is called once the destination is known, also with each pane's id, width and
  state. `onCollapsedChange`, `toggle` (through `ref`) and `stacked` are new.
- Content is clipped with `overflow: clip`, so focus cannot scroll a pane; hidden content is moved
  out of the strip for IntersectionObservers; child selectors let groups nest; the grab area is
  set per group; a lost pointer capture ends the drag;
  a press as a spring ends frees the panes again rather than trusting the last render.
- The chevrons come from `lib/icons`, and reduced motion from `lib/use-media.ts`, which follows a change
  while the page is open. A press or drag reads the query when it happens, as a change reaches the
  render only after the next frame.

### Portfolio chart presentation (2026-10-13)

Performance's header now holds the elapsed-day subtitle; its repeated chart title is removed. The four value tabs use 12px vertical padding, 8px gaps and single-line changes.
Their main amounts stay neutral; only the secondary change indicators use gain/loss colors.
Equity shows period return. Free Hugeicons provide direction marks.
Asset sort, scale and dim controls share the title row on wide panels and wrap beneath it
when needed.
The waterfall stretches to the contributor panel's height on desktop and remains 280px when
stacked. Its domain has 6% observed-range padding with a flat-data fallback; rounded ticks do
not inflate the domain. Gray endpoint bars, markers, amounts and cash tracks use the same
feature-local semantic token. Existing hover, pinned selection and contribution interactions remain.

### Portfolio Rust data source (2026-10-14)

The existing Arc components and visual controls are retained. Their values now come from
atomic, generated Rust API snapshots; the browser retains geometry, formatting and interaction.
No registry item was added. Loading/empty/error actions reuse the existing Alert, Skeleton,
Empty state and Button; a compact status reports reconnects while retaining the last snapshot.

### Portfolio open exposure (2026-10-16)

The owner explicitly requested a feature-owned implementation of the publicly observable
[Arc Sunburst](https://uiarc.dev/components/sunburst) interaction. The Pro registry item was
unavailable; no gated source or internal animation parameters were obtained. The reference
was inspected in its public interactive preview, including branch hover/dimming, legend
synchronization, rolling centre, continuous drill-down/return and keyboard inspection.
This is an authorized exception to the default Pro-item guidance above, not a registry install.

`features/portfolio/exposure.tsx`, `exposure-geometry.ts` and `use-exposure-drawing.ts` implement
two fixed levels over Rust's pair aggregates. The installed free Arc `AnimatedCounter` and
Motion tokens are reused unchanged; one `spring.smooth` progress value interpolates every arc's
angle, radius and opacity without React renders per frame. DOM nodes keep instrument/side ids
through updates and zoom; interruption starts from the painted geometry. Curved labels reverse
on the lower semicircle and hide when space is insufficient. Their foreground/surface outline
matches the public preview's readable treatment over coloured arcs. `useMedia(REDUCED_MOTION)` (`lib/use-media.ts`)
subscribes to preference changes because the installed Motion hook samples only on mount;
the centre counter remounts only when that preference changes. CSS Modules use existing semantic
surface, series, gain/loss and focus tokens. No package or icon was added.

Deliberate adaptations: pairs inside, long/short outside, no navigation beyond a pair, a
zoom-scoped four-value summary, exact USD and parent/total-share tooltip, alphabetical complete
pair legend, zero-side rows without sectors, stable instrument colours, a 340px chart and
640px container breakpoint. Keyboard/touch controls, an accessible table, live-selection
preservation and immediate reduced-motion updates serve the Portfolio use case. Validation
and public-reference comparison are recorded in the
[execution plan](../../docs/plans/completed/portfolio-exposure.md).

## Skullet (loading states)

Source: upstream commit `8b17ed7`, built unmodified into [`vendor/skullet`](../../vendor/skullet/README.md)
(MIT; hashes in `SHA256SUMS`), by the exception in
[ADR 0013](../../docs/decisions/0013-skullet-loading.md). Changes to Arc components for it:

- `avatar`: a photo still downloading shows a skeleton.
- `command-palette`: `loadingLabel` shows skeleton rows while there are no items yet.
- `notification-center`: `loading` and `error`, which the empty list and its header would otherwise
  present as nothing to read.
- `skeleton`: no longer used by features; `line-chart` still imports it.

## Wallet cards

`features/wallets/wallet-card.tsx` is Dexera's own: Arc has no generated engraving. A card is
neutral, with one chart line color as ink ([ADR 0004](../../docs/decisions/0004-ui-library.md)).
The engraving and the pen stroke come from the shortened address already shown, so they tell
nothing more, and both blur with it while streaming.

## Connecting a wallet

The connect dialog is Arc's `dialog` with Dexera's own steps (2026-12-01): `pocket.tsx` holds the
wallets as cards to take out, `code.tsx` draws a wallet app's code as the card's other side, signing
happens on the card's line, and `dock.tsx` is Arc's `button` made round, named by Arc's `tooltip`.
Arc has no such items. The code is black on white in both themes, which a camera needs.

## Moderation (2026-12-01)

Installed from Arc's free items, with `lucide-react` replaced by `lib/icons`. `elastic-slider` takes `tag`, which drops the bubble where
the value shows large nearby:

| Item              | SHA-256 (first 16) | Files under `src/components/arc/` |
| ----------------- | ------------------ | --------------------------------- |
| `elastic-slider`  | `616dfad46c9648eb` | `elastic-slider/`                 |
| `hold-to-confirm` | `0a92cc7e0e937c1b` | `hold-to-confirm/`                |
| `timeline`        | `7c8ecf8f2c668101` | `timeline/`                       |

`hold-to-confirm` times a hold from the press's and release's event timestamps (2026-12-09): the
fill only shows it, and a timer finishes it while held. Before, only the end of the fill completed a
hold, so on a busy page the release could be handled before the fill drew its last frame and a full
hold was dropped.

`dialog` takes `leading`, a control before the title, for `components/steps`: the dialog that asks one
thing at a time, its rows, portraits and lists. `text-morph` shows the dial's value.

Built from them in `components/moderation`: the standing dial (a scale from taking part to banned,
colored by how serious the stop is), the commit panel (what a change means, then a press, or a hold
for what shuts someone out or cannot be undone) and the log. Reuses `dialog`, `segmented-control`,
`switch`, `input`, `badge`, `avatar`, `alert`, `button`, `dropdown-menu`, and Rare UI's
delete button and `toast`. The form dialog moved from `features/terminal` to `components/form-dialog`.

## Intelligence (2026-12-07)

Nothing was installed. The page reuses Arc's `tabs`, `calendar`, `popover`, `tooltip`, `button`,
`alert`, `empty-state` and `drawer`, with `components/loading`, `fetched-view`, `market-logo` and
`icon`. Free Hugeicons: `News01Icon` (navigation), `NewsIcon`, `ArrowLeft01Icon`,
`ArrowRight01Icon`, `ArrowDown01Icon`, `Calendar03Icon`, `Cancel01Icon`, `Tick02Icon`,
`TextAlignJustifyLeftIcon`, `Menu01Icon`, arrows,
`HelpCircleIcon` and `ChartCandlestickIcon`. Dexera's own pieces, on Arc's tokens in CSS modules:
the day control (`day-picker.tsx`: previous and next day arrows with Arc `tooltip`s around a
button naming the day, which opens Arc's `calendar` in a `popover` with three jump pills above it,
and a Back to today button off today), the topic and market menus and the
two-icon row toggle (`filters.tsx`): each menu is a pill naming the choice with a cross to clear
it, opening an Arc `popover` that lists the day's values busiest first with a checkbox (any number
may be picked, and "All" clears), a share bar, a count and, for markets, a logo and the lean's color, which Arc's `select` and `dropdown-menu` (text
options only) cannot show. Arc's segmented control takes text labels only, hence the toggle. The others are the feed rows,
the impact cards, and the market cards and topic rows with their hourly columns (`pulse.tsx`, where a
market card lifts on hover with `--shadow-raised`, shows an arrow, and reads out the hour under the
pointer, none of it moving under reduced motion). The cards render through `virtual-grid.tsx`, which
draws only the rows near the viewport (73 cards, about 20 drawn). A Markets menu of its own
narrows them and an Arc `switch` hides quiet markets. Topics (`topics.tsx`) is four stat tiles and
a topic by hour heatmap in one hue (`--series-1`, four steps, with a legend), the hour totals under
it and a line at now. Nine topics are too many for categorical hues, so color carries magnitude
only and the names label the rows.
Leaning up and down use `--success` and `--danger` as gains and losses do (ADR 0004).

The tab list is Rare UI's `gooey-nav` (2026-12-08), with Arc's `Tabs` and `TabsContent` still
drawing the panels. Two small changes make them meet: Arc's `tabs` exposes `useTabsSelect()`, which
selects a tab as a trigger would (so panels slide the right way and morph from the last height),
and each `gooey-nav` tab carries `data-value`, from which Arc's `tabs` reads the tab order. The
panels take `gooeyPanelId` and `gooeyTabId` as `id` and `aria-labelledby`. The list is `md`, `sm`
below 900px, inside a sideways scroller with edge fades that keeps the chosen tab in view.

## Intelligence market context (2026-12-08)

Nothing was installed. Positioning, Seasonality and Calendar and the outlook on Markets reuse Arc's
`tabs`, `dialog` (a market card's detail), `button`, `tooltip`, `badge` (crowding, volatility,
stale data, event notes), `empty-state` (`context-empty.tsx`, with the free Hugeicon
`ChartLineData02Icon`) and `line-chart` (net contracts by trader group, colored `--series-1`
onward, the speculators first and the smaller groups hidden until picked in its legend), with
`components/loading`, `fetched-view` and `market-logo`. The day control of the Feed serves every
tab, and Seasonality picks its market with the Feed's market menu in single select, so no
`select` or `segmented-control` is used. Dexera's own pieces, on Arc's tokens in
`context.module.css` (`context-charts.tsx`): one track for a figure from 0 to 100 in three looks
(a percentile rail with the three year range and a dot at this week, crowded ends tinted; a thin
gauge filled up to its dot, from the middle when centered, in the color its signal pulls; the
year's range from the low's color to the high's with a line at the price), a small net line around zero, signed bars (by month,
weekday and UTC hour, each a focusable item that reads out under the bars) and the year chart, an
SVG of the typical year's path as a tinted area with this year's line over it, a dashed line at
the chosen week and a readout under the pointer. Arc's `line-chart` was tried for the year and
dropped: it draws a missing value as zero, so this year's line fell to zero after this week. The
calendar (`calendar.module.css`) is Dexera's own: countdown tiles for the next major events, a
month board of buttons with roving focus, chips per event and dots on a phone, and a day rail
where the mark's fill and halo carry importance. Each kind of event keeps one `--series-N` color
on the tiles' dot, chips, dots, rail and the market detail's ticket, with no legend, and the
expiries share `--series-neutral`, which also colors the positioning chart's fifth group on. Both
are set once in `palette.module.css`. Arc's `calendar` stays in the day picker only, since its
cells cannot carry events. Market cards are minimal (lean bar, hours, the outlook's direction) and
open the detail in Arc's `dialog` (`market-detail.tsx`, `market-detail.module.css`): a verdict
tinted by its lean with confidence as three pips, signal rows with a small picture each (the day's
hours, or the shared track as a gauge marked at its middle) that lead to their tabs, and the next
event as a ticket with a date stub. The dialog portals outside the page, so it composes the page's
palette (`palette.module.css`). The figures heading Positioning, Seasonality
and Topics are one `Stat` (`stat.tsx`, `stat.module.css`), as tiles on Seasonality and Topics. Up
and down, long and short use `--success` and `--danger` as gains and losses do (ADR 0004).
Neutral readings stay on the text tokens.

## Intelligence lean and funding (2026-12-09)

Nothing was installed. A market card's lean is a chip on Arc's `hover-card` (`lean.tsx`,
`lean.module.css`), which opens on hover or keyboard focus and toggles on a tap. It is the only
thing at the card's foot, so the news words there give way to it. Its hover card leads with the lean
and the score, then draws the factors as a tug of war (down grows left from the middle, up right, a
block per factor as wide as its weight, marks at plus and minus 2 where a lean begins and a knot on
the score), then lists them in one list, those pulling up, then down, then those that only shape
conviction, each as its reason and its weight in ticks out of three, and ends with conviction in
pips alone, its word kept for screen readers. All of it is Dexera's own CSS. The card now opens
through a button stretched over it, so the chip stays its own control. The market's dialog keeps its
signal rows without a breakdown. The card portals outside the page, so it composes the same palette
(`palette.module.css`) as the page and the dialog. The dialog's verdict shows the same conviction
bars (`Conviction`), larger, with no word and no "Outlook" label. The Funding tab (`funding.tsx`) draws the
same board as Positioning (`context-board.tsx`: list, rows, head, scale and skeleton), with the
track, net line, `Stat` pairs and `badge`, and Arc's `line-chart` for the
annualized rates around zero. Under the chart, Dexera's own span strip (`span-brush.tsx`) draws the
whole history small with the span shown as a lit window ending today. Dragging or clicking anywhere
on the strip sets the window's start, marks snap it to 7, 30 or 90 days (or "All" while the history
fills), and the window's edge is a slider for the keys (arrows by a day, page keys between marks).
It replaced Arc's `segmented-control`, which could only offer the three spans and said nothing about
the history around them. The calendar's `badge` says when some dates are missing.

## Economic calendar (2026-12-11)

Nothing was installed from npm. The calendar upgrades Intelligence's Calendar tab with Dexera's own
CSS module (`features/intelligence/calendar.module.css`) composed with Arc's
`toggle-group`, `checkbox`, `popover`, `input`, `badge`, `button`, `dialog`, `tooltip` and `empty-state`, plus free
Hugeicons (`Coins01Icon` for crypto schedules). Country flags (`public/assets/flags/*.svg`, 75 4:3
SVGs) are carried static files from `flag-icons` 7.8.0 (MIT License, copyright 2013 Panayiotis
Lipiridis; license kept in `public/assets/flags-LICENSE.txt`), served directly by Cloudflare Static
Assets (`public/_headers`) so flags render consistently across operating systems with no external
browser requests.

The calendar's controls were reworked on 2026-12-12. Arc's free `toggle-group` was installed with
`pnpm exec shadcn add @uiarc/toggle-group` (registry response SHA-256 first 16 `f2e25fefee0339f0`,
files under `src/components/arc/toggle-group/`, only reformatted by Biome; the existing `motion-tokens.ts` was kept)
for the impact strip. The date presets' `segmented-control` became Dexera's week strip
(`calendar-range.tsx`, a Motion layout highlight on the `morph` spring, instant with reduced
motion); the impact dropdown became a toggle strip, and the economy and sector dropdowns and the `switch`
for crypto became two popover pickers built from Arc's `checkbox` (a "Select all" row, group rows
for major and other economies), with free Hugeicons (`FilterResetIcon` for reset). The Table/Month `segmented-control` became
two icon buttons at the end of the filter row, styled like the news feed's row toggle. The event dialog
widens to two columns. Its chart or table switch for past releases moved from `segmented-control`
to the same two-icon pattern (`ChartLineData01Icon`, `LeftToRightListBulletIcon`), and its Ask Era
button became Dexera's own panel built from the Bloub avatar, plain buttons and an input
(`ArrowUpRight01Icon`, `ArrowUp02Icon`).

The three hand-built two-icon switches (the news feed's rows, the calendar's Table/Month and the
dialog's Chart/Table), each styled a little differently, were replaced the same day by one
`IconToggle` (`features/intelligence/icon-toggle.tsx`) on Arc's installed `toggle-group` in single
mode at its small size, each icon item wrapped in Arc's `tooltip` with the native title left empty.
They now read as a radio group with a gliding fill, like the impact strip, and their CSS is gone.

## Market statistics (2026-12-07)

The terminal header's statistics (`features/terminal/market-header.tsx`) are Dexera's own CSS on
Arc tokens, composed with Arc's `tooltip` (`openOnPress`, so a tap explains a label on phones) and
Skullet's `LoadingValue`. Arc's `countdown` was considered for the time to the next funding
payment and left out: it is a launch timer with rolling digits, too large for a statistic beside
its rate, and digits rolling every second would pull the eye. The clock is a 12px ring drawn in
SVG that empties over the hour, with a linear one second step only without reduced motion. The 24
hour range is a 3.5rem track with a mark at the price's place, in the foreground color: position,
not a gain or loss. Narrow columns keep the statistics on one row and hide the least read ones by
priority (`data-hide` on each, at 48rem, 40rem and 32rem container widths) instead of a grid,
which split related statistics across rows.

## Manual market replay

The replay page reuses Dexera's canvas chart, market logos, existing Arc Button, Dialog, Input, AnimatedCounter and EmptyState, and shared Skullet loading overlay and cooldown notice. The chart toolbar opens a candle picker with a canvas selection marker. A right-click preselects a candle. The replay clock, minute ruler and step control share a transport below the plot. Play/Pause, playback speed and Next candle share the transport. Speed uses the existing Arc DropdownMenu in its single-choice mode, with a compact multiplier button and the delay per candle shown in each option. Only the newly revealed candle grows its body and wick, with reduced motion respected alongside clock and P&L transitions. Both start surfaces use Arc DatePicker, Calendar and Select for the UTC day, hour and minute. Calendar accepts a reference civil day for its today indicator across time zones. Available windows and costs use the existing Arc dialog. The closed trade drawer opens its historical entry. At phone widths the execution ticket sits below the chart. A completed portfolio replay links back to the source drawer. The result replaces playback with a fill timeline and uses two signed bars on a common scale, Arc AnimatedCounter for the net difference, MarketLogo and an Arc Button for the following trade. A native disclosure keeps execution details accessible while leaving the primary action in view on phones. Reduced motion removes the bar reveal and transition.

Replay uses the terminal's existing Arc SegmentedControl for the same five chart intervals. On phones the control fills the row below the market. The playback control names the minute step in wider views. A changing interval keeps the existing chart, indicators and drawings mounted.
