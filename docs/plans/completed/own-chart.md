# Dexera's own chart

Owner: Dexera maintainers | Reviewed: 2026-11-30

## Objective

From the owner's request on 2026-10-11: build Dexera's own charting component and remove the
TradingView chart. It must be fast and efficient, look alive, draw the price in several ways
(candles and a line now, more later), let people draw with a toolbox (rectangle, freehand, and
complex tools such as Fibonacci), pan and zoom, take indicators (RSI, volume profile and more
later), stream live data, and fit the terminal's black and white Arc design.

Follow-up the same day: there will be many indicators (custom ones too) and drawing tools, so
views, indicators and tools must be modular plugins that need no change elsewhere to add.

Out of scope: drawings and settings stored per account in the API, running user-written
indicator code, chart layouts with several charts, order lines.

## Decisions

- A canvas engine in plain TypeScript with no charting dependency, and React only for the
  controls around it ([ADR 0010](../../decisions/0010-own-chart.md)).
- Views, indicators and drawing tools are plugins behind three contracts, listed in a
  `ChartRegistry` the chart takes as a prop; callers extend Dexera's registry with their own.
  Options are declared as data, giving each plugin its form, validation and typed values.
- Indicators are instances with options and a color, computed by studies that describe plots;
  the chart renders, scales and labels plots, and a `draw` hook covers the rest.
- Drawings keep time and price anchors; the terminal stores settings and drawings per market in
  `localStorage`, validated when read, until an API store exists (open decision).
- The built-ins prove each part of the contracts: volume (strip, histogram), SMA and EMA
  (overlay, options), Bollinger Bands (several lines and a band), RSI (pane, fixed scale, levels),
  MACD (a kernel chained on another, histogram), the visible range volume profile (price bins
  through `draw`), and the parallel channel (three anchors).
- Indicators and drawings take colors from five muted `--chart-line-*` tokens and the ink, the
  one deliberate hue beyond the market colors, so lines stay distinguishable without competing
  with the candles.

## Acceptance criteria

- [x] `components/trading-chart` and the `lightweight-charts` dependency are gone; the terminal
      uses `components/chart` with the same data flow (history as props, ticks through a ref).
- [x] Candles and line views, switched from the chart and remembered.
- [x] Pan (drag, swipe, wheel, momentum), zoom (wheel, trackpad and touch pinch, keys, time
      axis), price axis scaling with Auto to fit again, Go to the latest price, older history
      loading as the view nears the start.
- [x] Toolbox: cursor, trend line, horizontal line, rectangle, pencil, Fibonacci retracement,
      magnet, hide, undo and remove; drawings select, move and resize, and survive reloads.
- [x] Indicators from a searchable picker, several of a kind with their own options and color,
      hidden or removed from the legend: volume, SMA, EMA, Bollinger Bands, RSI, MACD and the
      visible range volume profile.
- [x] Drawing tools with options and colors set from the selected drawing's toolbar, including
      a three-anchor parallel channel; stored drawings keep their options.
- [x] Drawing colors from Arc's color picker, in place from the drawing toolbar only for now:
      palette colors keep following the theme, picked ones are kept as hex, and the kept swatches
      are remembered; options use checkboxes, and drawing settings have no title.
- [x] Tools grouped by category in the toolbox (Lines, Fibonacci, Shapes, Freehand), each button showing
      the tool last picked from its menu; the clicked drawing's toolbar floats, can be dragged
      around the plot, and hides or removes that drawing.
- [x] Adding a view, indicator or tool is one file and one registry entry; registered plugins
      are covered by contract tests.
- [x] Live: each tick updates the newest candle with an eased close, the price label counts down
      to the candle's close, the line view ripples.
- [x] Reduced motion turns off easing, momentum and ripples; phones keep vertical page scroll.
- [x] Unit tests for the pure parts and a smoke test that draws, switches and reloads.

## Evidence (2026-10-11)

| Command                          | Result                                                                   |
| -------------------------------- | ------------------------------------------------------------------------ |
| `pnpm check`                     | Passed: format, architecture, docs, contracts, types, all tests, Clippy  |
| `pnpm --filter @dexera/web test` | 70 passed, including 20 chart tests (contracts over every plugin)        |
| `pnpm build`                     | Passed                                                                   |
| `pnpm smoke` (ports 21964/21965) | 59 passed, 1 skipped (existing); the chart test passes on desktop, phone |
| `pnpm dev` and Playwright probes | Desktop and Pixel 7: picker, settings, every indicator, channel, reload  |

The first probes drew a rectangle, a Fibonacci retracement and a pencil stroke, switched to the
line view and reloaded with everything kept, and drew a trend line by touch on a phone. After the
plugin rework, a probe added two SMAs (one set to 50 in a new color), Bollinger Bands, MACD, the
volume profile and RSI from the picker, drew a parallel channel by drag and click, recolored it,
extended a trend line and reloaded with all of it kept; a phone probe searched the picker, opened
RSI's settings from its legend name and removed it, without horizontal overflow. No probe logged
a browser error. The smoke test first failed twice: a press right after Escape landed on the
settings panel while it faded out, and a drag started on the selected drawing's toolbar; the
test now waits for the panel to leave and starts the drag above the toolbar.

A cleanup pass then gave every plugin one base (`plugin.ts`), typed the palette from one token
list (`palette.ts`) and price sources from one table (`indicators/inputs.ts`), named drawings'
points `anchors` and settings' view `series`, moved volume's default and colorless settings onto
its definition (`byDefault`, `accent: false`), routed plot painting and legends through one
`Paint`, and split the controls out of `chart.tsx`. Smoke ran on other ports because a dev server
held the default ones; a probe against that server checked the swatches resolve all six tokens,
arrow keys move between them, volume's settings have no color row, and no browser error logged.

A follow-up grouped the toolbox by category and made the drawing toolbar float. It also found
the thin line beside the toolbox after `Esc`: Arc's keyboard focus outline (`!important`) around the
plot canvas, clipped by the chart everywhere but that edge; the chart's own inset ring
sat on top of it. Both are gone. A probe on the dev server picked the horizontal line from the
Lines menu (it took the button and was stored), drew a rectangle without its toolbar appearing,
clicked it to bring the toolbar up, dragged it and pushed it past the plot's corner (it stopped
at the edge), hid the drawing and saw no outline after `Esc`, with no browser error.

Arc's color picker then replaced the swatch row. A probe dragged a drawing's color in the
toolbar's picker (stored as hex), picked a palette swatch (stored as its index), saved a swatch
(kept in the settings), opened the picker from a trend line's and Bollinger Bands' settings, and
compared the toolbox's tooltip with the view switch's, now the same; no browser error logged.

A second cleanup pass gave indicators and drawings one base (`ChartItem`, whose `hidden` is set
only when true) and one way to apply a change (`changeItem`, options checked against the
plugin's schema), used by the legend and the engine alike, and one parser for what every stored
item holds. Stored drawings past the limit now keep the newest, as the engine does. The toolbox
moved to `toolbox.tsx`, the draggable bar's layer into `drawing-bar.tsx`, the pop motion into
`pop.ts`; `color-field.tsx` became `chart-colors.tsx`, and the engine's unused `setTheme`, an
unused style and the floating button group's leftovers from its side tooltips went. `pnpm check`
and `pnpm smoke` (59 passed, 1 skipped, on other ports) passed. A probe on the dev server picked
the horizontal line from the Lines menu (stored, focus on the plot), dragged the bar, pushed it
past the corner (it stopped inside the plot), deselected and reselected the drawing (the bar came
back where it was left), hid it and showed it again (no flag stored), with no browser error.

The same pass then covered the rest of the change. The price pane's key became one constant
(`PRICE_PANE`), reserved as a plugin type and refused as a stored indicator id, which could
otherwise have shared the price pane's scale. Finite number checks share `isFiniteNumber`
(`lib/scale.ts`), the pane layout's numbers are named, and the stored markets are capped when
saving as well as when reading (`withMarketDrawings`), where saving had let them grow until the
next load. Tests cover the reserved key and the cap. The vendored color picker and text morph
have no unused style or local, and the trading terminal plan no longer calls the chart interim.
A last sweep of the plugins found the up or down rule written five ways, now `closedUp`
(`math.ts`), and the round line stroke written three times and the line series repeating the
plots' line, now `strokeRound` and `strokeValues` (`frame.ts`). The vendored color picker keeps
its upstream structure beyond the recorded Dexera changes, so registry updates stay easy to diff.
Read line by line, it and the text morph then took small recorded changes for repetition they
held (`UI-SOURCES.md`), and the indicators read their price through one `priceInput`
(`indicators/inputs.ts`); the recompute test still matches every indicator.

A last sweep had three reviewers read every touched file in full (the engine; the plugins and
core modules; the controls, terminal and `lib`) and list what fell short, each finding checked
against the code before it was changed. It fixed three faults: the keyboard and button zoom
shifted the view half a bar each time (`rightFor` now inverts `xOf` for every zoom), a slightly
moved click on a drawing recorded an undo step (pan, draw, move and reshape now share one
`DRAG_THRESHOLD`), and the legend kept its old format after a precision change. It also made
`Pane` a discriminated union, named the engine's remaining numbers, shared view updates, lookups
and pinch geometry, and dropped its casts; gave the plugins shared canvas helpers (`labelBox`,
`fillDevicePaths`, `translucent`, `columnWidth`, `LINE_WIDTH` in `frame.ts`, `rangeOver` and
`upsertBar` in `math.ts`, `yAt` for the channel), typed category names, guarded palette parsing
without casts, and unexported what nothing else uses; and moved the ticker and legend onto one
`ValueStore`, every stream's backoff onto `reconnectDelay`, stored markets onto validated
`InstrumentId` keys saved from an effect, and typed CSS custom properties so styles need no cast.
The chart's accessible name now says its view instead of always "candles". The three things the
pass first left alone then went too: Arc's and rare's custom property casts (no longer needed),
the e2e test's literal storage key (it imports `CHART_STORAGE_KEY` from `chart-storage.ts`, the
module the terminal writes with), and the index casts in kernels and canvas loops (guards, and a
typed lookup for line colors). The casts that remain are where TypeScript cannot follow: the
`define*` helpers' schema variance, `Object.keys` in `lib/records.ts` and a tuple's `map` in
`theme.ts`.
`pnpm check` and `pnpm smoke` (59 passed, 1 skipped, on other ports) passed after it, with unit
tests for the zoom inverse, `upsertBar`, `reconnectDelay` and the instrument keys. A probe on the
dev server drew a rectangle, clicked it with a 2 pixel jitter (one undo then removed the drawing,
so the click recorded no step), drew a pencil stroke, a channel and a Fibonacci retracement
(stored and drawn), and repeated the earlier toolbar and color probes, with no browser error.

A verification sweep then had three fresh reviewers read the same files in full, told what was
already settled and asked to say so when nothing material remained. The controls and terminal
came back clean apart from three nits, all fixed (a stale comment, the plot's right and bottom
insets now following the phone inset, and the drawing toolbar now being Arc's own small floating
tray, its grip in the group's new `leading` slot, instead of a copy of the tray's styles). The
engine and plugins gave one default series view (`defaultSeries`), named the last numbers (live
dot and ripple, tick and label insets, touch reach), dropped MACD's repeated scale format and a
second array check, and shared the palette's indices and the guide dash. The vendored code gave
one fault: in the toolbar's color picker, Escape while editing a typed value closed the panel
(Radix's layer sees Escape first); the picker now marks a typed value in progress and the popover
leaves that Escape to it (`isEditingColor`), which a probe confirmed (the first Escape restored
the value, the second closed the panel). The rest was record keeping in `UI-SOURCES.md`.

A third verification round, with the same instructions, found one fault and two false records:
the indicator picker was unmounted the moment it closed, skipping Arc's dialog exit (Arc's
`DialogContent` already shows only while open, so the guard went); a comment in `engine.ts` that
no longer sat over the constant it described; and `UI-SOURCES.md` counting one change to the
floating button group where there are three. Its cosmetic notes were taken too: one `distance`
helper for the engine's three point distances, and named metrics for the price tag.

A fourth round cleared the vendored code and found two faults elsewhere. A second finger landing
while one moved or reshaped a drawing started a pinch without settling that press: a move went
unreported to storage, and a press that never moved left an empty undo step. The pinch now
settles it as a lifted finger would (`settleEdit`), which the new touch test in
`tests/e2e/terminal.spec.ts` covers; a probe failed all three of its checks with the line removed
and passed them with it. The drawing toolbar's popover swapped the color picker for the settings
form during its exit fade, since its content followed the open panel; it now keeps the panel
last opened, and a probe sampling it every frame of the fade saw only the picker (the settings
form, with the old code). Also fixed: a `data-tool` attribute nothing read, a false comment on
`lineColor`, the time axis's own minute, hour and day (now from `lib/time.ts`), and two unnamed
dashes. `pnpm smoke` serves the last build rather than making one, so it runs after `pnpm build`:
on the stale build the new touch test failed as the fault predicts, and after rebuilding all 61
tests passed, one skipped.

A fifth round traced the engine's pointer, touch and keyboard handling and found five more faults.
A click or tap on the price axis turned off the auto fit before anything moved; the axis drag now
waits for `DRAG_THRESHOLD` like the others. A pan the browser cancelled (a page scroll) still
counted as a tap and left a crosshair. A study's `invalidate` redrew its plots but not the legend,
whose key does not change when late values land; it now reports the legend again, as a precision
change does (`refreshLegend`). Undo during a press on a drawing popped that press's own step, then
the release popped a real one or reported a move with no step; undo now settles the press first.
A third finger replaced a pinch with a pan, a selection or a draft; it now leaves the pinch to the
first two. The UI side found the drawing toolbar's panel left open, unanimated, when Hide or
Remove took the toolbar away; both now close it first, and a probe saw the popover go to its
closed state before leaving (it stayed open with the old code). Dead or doubled: the legend's
`live` flag, the layout's plot size and time axis height (the constant is the one source), the
Indicators button's gap class, a public `zoom` nothing outside called, the latest view's right
edge written three times (`latestRight`), and the frame length written twice (`FRAME_MS`, now in
`math.ts`). Two e2e tests cover the axis click, undo during a press and the third finger; run
against the previous engine, both failed at those steps, and both pass on desktop and mobile.

A sixth round found the deepest fault yet: older history arriving mid-gesture shifted the view's
right edge but not the indices a pan, a pinch or a tween held, so the next move jumped back by a
page and could set off another load. `setBars` now shifts them too (`shiftIndices`); a probe
holding a pan through a load saw the edge move one bar on the next pixel, where the old engine
jumped 302 bars and kept loading until it held 7,800. A pinch left the first finger's crosshair
behind, and a time axis click with a few pixels of jitter zoomed; both now behave (a probe saw
both fail on the old engine). Also fixed: a press on a drawing takes its undo step only once it
moves, so a click at the undo limit no longer drops the oldest step; a draft records that it
moved as it goes; the line view's live dot and ripple are clipped to the price pane and drawn
only when the price is in it (`liveDot`); the Fibonacci diagonal uses `GUIDE_DASH`. On the UI
side, the market, room and indicator searches repeated one frame (dialog width, the palette's
frame stripped); it is now `components/command-dialog`, which each sets only sizing hooks on. The
magnet keeps one label with its pressed state, the drawings' visibility button is an action as in
the legend (no pressed state), and an `outline` Arc's focus ring overrides, a `small` color the
palette already sets, and three popover props equal to their defaults went.

A seventh round found eight more. In the engine: a live bar the view follows moved the view but
not a held pan, pinch or tween (`update` now shifts them too, through `shiftIndices`); a draft
survived a switch to another market, its free anchor still following and the next click
committing it there (a new series now drops it, as it resets the view; a probe saw the old engine
commit it to the new market); a pressed touch the browser took for a scroll left a crosshair, as
did a finger lifted after moving a drawing (any touch drag now clears it; the probe saw the old
engine keep it). In `use-market.ts`, an older page still in flight when a reconnect reloaded the
history was joined to the reloaded bars with a gap between them; a page now lands only if the
oldest bar is still the one it was fetched before. In the searches: a pick cleared the query and
refocused the field while the dialog faded out, and Escape with a query closed the dialog instead
of clearing it first, since Radix sees Escape before the palette. `CommandDialog` now asks the
palette not to reset on a pick (`resetOnSelect`, recorded in `UI-SOURCES.md`) and leaves an
Escape in a filled field to it. Cmd K opened the market search over another dialog, and now
leaves the shortcut to that dialog. The market search's asset name style reached the empty
state's text, and a rooms CSS comment described the wrong element. A probe saw all three search
faults with the fixes reverted and none with them.

An eighth round found nine, and one false record. Removing every drawing (or the last one) could
not be undone: the preferences dropped the market's empty list and handed the chart a shared
empty one, which it took for another market's and cleared its undo history. The preferences now
keep the current market's own empty list in memory and leave it out of storage
(`storedChart`); a probe undid a Remove all. Vertical grid lines for ticks past the plot's edge,
and the crosshair's vertical line on a bar past the right edge, reached into the price axis;
both stay in the plot now. A wheel turn or a view key during a held press was undone by the next
move; both now wait while a press holds the view (a probe saw the spacing unchanged). The volume
profile's POC in the legend kept an old price when a tick changed the newest bar while the
pointer was on an older one; the legend's key now has a bars version. `loadOlder` lost a
condition the reload guard made dead. In the controls: the Indicators button at its limit was
natively disabled, so its tip saying why never reached the keyboard; Arc's `button` gained
`focusableWhenDisabled` (recorded in `UI-SOURCES.md`) and a probe focused it, read the tip, and
saw Enter and a click open nothing. The drawing toolbar's Hide used its own label and the struck
eye where the toolbox and legend use the shared helpers (the open eye for a shown item). Shortcut
hints read ⌘ everywhere; `lib/shortcut.ts` now writes ⌘ or Ctrl by platform, for the market
button, the palette (a new `shortcut` prop) and the Undo tip, which a probe read as Ctrl on a
Windows platform. The room search cleared its delete error as it closed, so the alert vanished
mid-fade; it now clears as the search opens, through one `openSearch`. `UI-SOURCES.md` said the
chart used one of the floating button group's three Dexera changes; it uses all three.

The full smoke run then twice took over 40 minutes with 11 and 12 failures across auth, chat,
alerts and the terminal, tests hanging for 15 to 28 minutes on context close, with the machine's
load near 10 from other applications. The terminal suite on one worker passed in 39 seconds, and
the whole suite on two workers (`pnpm smoke --workers=2`) passed, 63 with one skipped, in 4
minutes: the load, not the change, stalled five workers.

A ninth round found six. Live bars reached the engine at once while published history reached
it a render later, so a bar arriving in between was applied to the old history and then lost,
and a candle closing during a page load made the engine take the next history for a new series
(the view jumping to the latest bars). The chart's handle now takes history at once
(`ChartHandle.setBars`), which `use-market` calls as it publishes; the `bars` prop then finds it
already applied. A press on the empty plot deselected before it moved, so a pan or a pinch to
look at a selected drawing lost it; a click now deselects on release. The threshold's comment
claimed drawing was gated by it. On the UI side: the drawing toolbar's panel and the room search
have no trigger, so closing them left focus on the page body; `lib/focus.ts` (`focusOnClose`)
now returns it to the panel's button or the room switcher unless focus has moved on, the room
forms use it too, `CommandDialog` takes a `returnFocus`, and Hide or Remove on the toolbar sends
focus to the plot. The tool category menu announced checkboxes for one choice; Arc's
`dropdown-menu` gained a radio mode (`value`), recorded in `UI-SOURCES.md`. A probe saw focus
back on Color and on the room switcher, on the plot after Hide, the selection kept through a pan
and cleared by a click, and the menu's items as radios.

A tenth round cleared the vendored code and found seven elsewhere. A touch press acted before it
was known to be a tap: a finger on a drawing selected it, and one placing a draft's next anchor
placed it, even when the press became a pinch or a page scroll (and the pinch then dropped the
draft). A drawing is now selected when its press moves or ends as a tap, a waiting anchor is
placed on release (a `place` press), and a pinch drops only a draft being dragged out; a probe
tapped a trend line's first point, pinched, tapped the second and got one trend line. A market
without history never showed its live bars, since the engine ignored them while empty; the first
now starts the history, a new series clears the last market's price range, and drawings wait for
bars. Cmd/Ctrl Shift Z undid (redo elsewhere), and Cmd/Ctrl with plus or minus zoomed the chart
instead of the page; view keys are now plain only (`viewKey`), and undo ignores Shift. The hover
outline and move cursor stayed on whatever came under a still mouse after a delete, undo or view
change; the hover is now found again with every base redraw (`rehover`). On the UI side, removing
an indicator from its legend, and Auto or the way to the latest price used from the keyboard,
left focus on the page; they now hand it to the plot (`focusPlot`). The room forms claimed to
start fresh but kept a cancelled entry, behind an `open` guard that never acted: each opening now
mounts them afresh (a `key`), so nothing resets while they fade out. A probe saw all of it: no
selection from a pinch's first finger, one from a tap, the tap-pinch-tap trend line, history and
zoom untouched by the modified keys, no hover after Delete, focus on the plot after Auto and a
legend Remove, and an empty name in a reopened room form. These were checked on the new code only.

An eleventh round found six. The engine kept its view only when new history ended on the same
bar, so a reconnect whose catch-up appended the bars that closed while away took the "new
series" path: the view jumped to the latest bars, a fling stopped, a draft went and manual price
scales returned to auto. History now continues the series while it still holds the newest bar
(following on by the bars appended when the view showed the newest), and `use-market` publishes
an empty history first on a market or interval change, so only that starts over. With many
indicators in their own panes on a short plot, the panes' least heights summed past the plot and
painted over the time axis; past that point every pane now takes an equal share (a probe on a
phone with ten saw them end exactly at the plot's bottom). The `place` press's comments said a
tap where any press ends places the anchor, and the step moving a waiting anchor was written
three times (`moveWaitingAnchor`). On the UI side, the room form dropped its button's spinner as
it faded out after a success (it stays pending now; only a failure resets it), the two forms
repeated the name and password fields (`RoomNameInput`, `RoomPasswordInput`), two stylesheets
hard-coded Arc's 18px checkbox square (now `--checkbox-size` and `--checkbox-inset` in Arc's
foundation, recorded in `UI-SOURCES.md`), `focusPlot` was written three ways in `chart.tsx`, and
the room search memoized a list whose inputs changed every render.

A twelfth round found six. The grabbing cursor never showed, since nothing refreshed the cursor
as a pan or a move got under way; a press now does as it passes the threshold (a probe saw it
during both). The magnet snapped freehand points and a whole drawing's move to bar prices, so a
stroke stopped following the hand and a moved drawing jumped between price levels; only anchors
placed by hand snap now (a probe's twenty pencil points with the magnet on matched no bar price).
`loadOlder` cleared its in-flight flag after the chart took the page, so a view still near the
start never asked for the next one; the flag clears first now, and once per outcome. On touch,
the legend followed a panning finger the crosshair no longer marked, and a crosshair from an
earlier tap stayed through a tap on a drawing or an axis; the legend shows the newest bar while a
finger pans, and a new touch press starts without the old crosshair. `ChartProps.bars` still
described the old same-end rule. The vendored color picker's icon import lacked the `Dexera:`
marker every other swapped import carries. The UI side found small ones: a tooltip side equal
to its default, two `onOpenChange` branches for an opening the trigger-less dialogs never report,
the checkbox stylesheet's token use without its marker, the toolbox's height limit not following
its phone margin (now one `--toolbox-margin`), and two lists of the settings that left out the
kept colors.

A thirteenth round found six; the vendored code came back clean. A plot widened by a resize or a
narrower price axis showed more of the start without asking for older history; both now check,
as every view change does. Home put the oldest bar's center on the plot's left edge, half off
screen; it now sits a half bar in (a probe saw the bar Home aimed for at x = 4 with 8px bars,
before the next page of history shifted the indices). The legend's "report again" value was the
empty string, which is also the key of an empty history, so a market switch through an empty
history could keep the last market's bar; the channels now start at, and reset to, `null`. The
rule for when the crosshair shows was written twice, in the overlay and the legend (now
`crosshairIndex`), and the time axis's fallback step repeated the table's last entry (now
`LONGEST_STEP`). On the UI side, the room list's early load, guarded by a ref set before the
fetch, never ran in development: Strict Mode's second run found the ref set after the first
fetch was aborted. The ref is now set once a load settles; a probe on the dev server saw one
load before the search opened. `pnpm check` and `pnpm build` passed; smoke on two workers passed
62 with one skipped, and the one failure, the desktop chat simulation waiting 120 seconds for a
simulated person to type, passed alone in 1.8 minutes (the same test passed on the phone in the
full run).

A fourteenth round found four in the engine. On a market with an empty history and no live bar
yet, a drawing press still made a drawing, at 1970 and price 0, and saved it, and the hit test
found drawings it did not draw; drawing, hitting and pressing a tool now share one `drawable()`
(a probe answering the history with no bars got a stored drawing without the guard and none with
it). A drag in an indicator pane slid a manual price scale too; only a drag that starts on the
prices moves them (a probe with RSI in its own pane saw the price range kept through an RSI-pane
drag and moved by a price-pane drag). `sent` carried a leftover second doc comment and `setBars`
said its rule twice, and the legend key's bar time, close and volume added nothing to
`barsVersion`, which every change to the bars bumps.
The UI side found five small ones, several from before this branch. Search keywords repeated what
the palette already matches (an indicator's category, a room's visibility, a market's name and
kind); the palette's `keywords` is now read only, so an indicator's list passes as is, and its
prop comments sat on the line of the declaration before them. The room switcher copied the
market selector's stylesheet (now one `selector.module.css`). A reaction chip's pill corner and
three other hard-coded corners broke the 10px rule (now `--radius-small`), with a fallback that
never applied. `clip` had a branch that sliced the same either way, `UI-SOURCES.md` listed the
dropdown menu's changes twice, and a room form's comment sent focus to a trigger the room search
does not have. `pnpm check`, `pnpm build` and smoke on two workers (63 passed, one
skipped) passed after these.

A fifteenth round's vendored review found two. The color picker kept four corners above 10px
(its trigger, icon buttons, saturation area and fields), the one Arc component still breaking
the rule, and `UI-SOURCES.md` did not say so; they now read `--radius-control`, recorded with
the other corners (a screenshot of the drawing bar's picker shows them). The slider's "no
`undefined` class" change could not act, since both sliders always pass a class; it is back to
upstream's line, and its record is gone. The UI review found one: the market selector's shortcut hint kept the
`margin-left: auto` that pushed it right before the shared label grew to fill the button, so it
did nothing; it is gone, and the hint stays at the end. The engine review found three. Without bars the crosshair still
showed, labelled 1970 and a price of 0; it now waits for bars like the drawings (one `hasBars`),
and a pane without a range yet shows no price label. A drawing tool pressed in an indicator pane
started a drawing clamped to the price pane's bottom edge; drawings start only on the prices,
and a press elsewhere pans (a probe's press in the RSI pane drew nothing, one on the prices drew
a line). A long, winding freehand stroke was cut to its first 600 points after simplifying,
losing its end, while a comment said it was simplified to that many; `simplify` now takes the
limit and coarsens its tolerance until the whole stroke fits (a unit test keeps a 1000-corner
zigzag's ends within 600 points). `pnpm check` (after formatting one line), `pnpm build` and smoke on two
workers (63 passed, one skipped) passed after these.

In a sixteenth round the vendored review found nothing. The UI review found two. The drawing
toolbar's Color and settings buttons, and a message's reaction button, open a panel but
announced themselves as toggles (`aria-pressed`), with nothing saying a panel opened, and a
tooltip came back over the open panel when the pointer returned to its button. Arc's floating
button group now takes `expanded` for such an action (`aria-haspopup` and `aria-expanded`, which
the tooltip already respects, with the pressed tint while open), recorded in `UI-SOURCES.md`; a
probe saw one tooltip over the open color panel with `pressed` and none with `expanded`. The
command palette's `trailing` comment named a venue no row has shown. The engine review found three. On phones the plot left vertical swipes to the page
(`touch-action: pan-y`), so the browser took any mostly vertical drag and cancelled it: the price
axis could not be scaled by touch, a drawing's vertical move stopped partway and was kept, and a
pan over prices scaled by hand lost its vertical part. The plot now holds every touch while a
tool is picked, a drawing is selected or the prices are scaled by hand (`updateTouch`, set with
each frame), a layer over the price axis always holds it, and a move or reshape the browser
cancels puts the drawing back. A phone probe saw an upward drag on the axis scroll the page 105px
before the layer and scale the prices after it, a cancelled move kept halfway before and put back
after, and a selected drawing moved by a vertical drag without scrolling. A comment named a zoom
button that does not exist, and strips' never-drawn labels widened the price axis.

A seventeenth round's vendored review found two: the color picker's opening clip still rounded
from upstream's 22px to 26px over the 10px tokens (it now grows from `--radius-control` to
`--radius-panel`; the app shows the picker only in place, and a browser check resolved the clip
to 10px), and `UI-SOURCES.md` counted three of the button group's changes in the chart, which
uses four with `expanded`. `pnpm check`, `pnpm build` and smoke on two workers (63 passed, one
skipped) passed on the code before these touch changes. The UI review found four in the chat's reaction picker and
the chart's stylesheet: closing the picker always sent focus back to the message's toolbar, even
after Reply or Edit had sent it to a field (now `focusOnClose`); the emoji just picked changed its
tint as the picker faded out (the picker keeps the reactions it opened with, mounted afresh each
time); a cast found the focused emoji; and the phone block's comment named a legend change it does
not make. The market selector's doc said its shortcut works from anywhere; it does not over another dialog. A probe saw the picked emoji's state flip as the picker faded on the old code and hold
on the new; the focus case did not reproduce in the probe (Reply's focus landed after the
picker's), so that fix rests on reading the code. After all of these, `pnpm check`, `pnpm build` and smoke on two
workers passed, 65 with one skipped, including the new test of an upward touch drag on the price
axis on desktop and phone (an earlier run had two tests stall 15 minutes under load, an alerts
test and the chat simulation, which passed in this one). The seventeenth round's engine review found three. An edit
from outside a held press (Delete, or a second finger on Remove, Hide or Clear while the first
holds a move) left the press running: its first move then saved an empty undo step and selected
the removed drawing, which also kept the plot holding every touch. Every edit now settles a held
move or reshape first (in `commit`, as `undo` already did); a probe that pressed Delete mid-press
saw a stale selection and three undo steps before, and no selection with one Undo restoring the
rectangle after. Price-axis labels were kept inside the whole plot, so the live price's two-line
label near the bottom of the price pane ran into an indicator pane's axis; a label now stays
beside its own pane (read, not probed). `use-market` fetched and converted the latest candles in
three places (now one `latest(limit)`). `pnpm check`, `pnpm build` and smoke on two workers (65 passed,
one skipped) passed after these.

An eighteenth round's vendored review found one: `UI-SOURCES.md` said every change carries a
`Dexera:` marker except the removed casts, but the corners moved onto the radius tokens (the color
picker's, and earlier the switch's, select's and toast stack's) carry none; the record now names
them as the second unmarked kind, listed by its corners entry. The engine review found two. Catch-up read
the stored bars before awaiting the fresh candles, so a page of older ones arriving meanwhile was
dropped when it stored its result (and then fetched again); it now reads them after. A move the
browser cancelled put the drawing back but kept the selection its first move made, which opened
the drawing's toolbar and kept the page from scrolling over the plot; the press now remembers the
selection before it and restores it (the phone probe saw the swipe leave the drawing selected
before and nothing selected after). `pnpm check`, `pnpm build` and smoke on two workers (65 passed, one skipped)
passed after these.

The UI review of that round found more in the chat's message toolbar. Deleting one's own
message left focus on the page once the message and its confirm went, and the list's tab stop on
the deleted id; focus now goes to the composer and the tab stop to the newest message (a probe
saw focus on the page's body before and in the composer after). A keyboard-focused toolbar
unmounted when the pointer crossed another message; the pointer now leaves the toolbar alone
while keyboard focus is in a message. The review also said Add reaction could not close its own
picker with a mouse, since the picker is anchored rather than triggered; a probe pressing it
step by step saw the picker close on both old and new code, so no guard was added. `.first` and
`.replying` were the same rule (now one class for the start of a run), `.message` was declared
twice, a time's font size was set and overridden, an avatar restated its default size, and
`UI-SOURCES.md` placed the color picker in a popover of its own and called the view switch Arc
buttons. `pnpm check`, `pnpm build` and smoke on two workers (65 passed, one skipped) passed
after these.

A nineteenth round's vendored review found nothing. The engine review found three. The layer over
the price axis was sized before the frame's labels could widen the axis, so for up to a second
(until the countdown's next frame) a strip of the axis scrolled the page; it is now sized at the
frame's end. `seriesView` fell back to the registry's first view for a choice that can never be
gone. Two terminal tabs overwrote each other's drawings and settings, each writing back the copy
it read on load: a tab now takes in another's save (the `storage` event) and skips a write that
changes nothing. A two-tab probe saw the first tab's rectangle lost when the second changed the
magnet before, and kept after; an end-to-end test now covers it. The UI review found more controls that left
with focus on them: taking back the only reaction of its kind, the composer's Try again and
Dismiss, the last Load earlier messages, and the chart's Try again. They now hand focus on, to the
message, the composer, the oldest message and the plot (`ChartHandle.focus`, the chart's one
`focusPlot`); a probe saw the reaction case land on its message. The composer named a class that
never existed, the message's class repeated `startsRun`'s rule for replies, the toolbar marked
each item icon only rather than the group, and the bin restated its default label. `pnpm check`, `pnpm build` and smoke on two workers (67
passed, one skipped, with the new two-tab test) passed after these.

In a twentieth round the vendored review found nothing again. The UI review found that a message
the stream removes (its author deleting it, or the person from another tab) left the conversation
pointing at it: with a picker open on it no toolbar showed again for the room's life, the list
lost its tab stop, and a reply to it kept failing. The conversation now drops those states, and
focus the message held goes to the composer; a two-person probe saw no toolbar on another message
after such a delete before, and one after. The message element's id was written out six times
(now `messageElementId` and `MESSAGE_SELECTOR`), and the colors section named three chart line
tokens of five. The engine review found two. Taking in another tab's save re-read
every market as new arrays, so any save elsewhere (even of a setting) cleared this tab's undo
history and draft; and since a drawing made here and one read back order their keys differently,
the taken-in copy differed from what was stored, so a tab that had changed anything wrote it back
and the echo cleared the first tab's history moments after each drawing. `adoptStored` now keeps
whatever reads back the same, settings and each market's list (and the empty list kept for the
market on screen), and what is taken in is not saved again; a unit test covers it, the two-tab
test now checks Undo stays enabled, and a probe saw Undo disabled after the other tab's magnet
change when everything was replaced, and enabled after. Auto showed only for the price pane
scaled by hand, though an indicator pane's axis scales too (on touch through the axis layer) and
Auto resets all; it now shows while any pane is scaled by hand. `pnpm check` and `pnpm build` passed; smoke on
two workers passed 66 with one skipped, and the desktop chat simulation, again waiting out its
120 seconds for a simulated person to type, passed alone in a minute.

A twenty-first round's UI review found three more controls leaving with focus. The room's load
Try again went with the alert as the room loaded again, with the composer still off; focus now
goes to the room switcher first (read, not probed). A drawing's Color or settings panel, and an
indicator's settings, open in one tab while another tab removed the drawing or the indicator,
left with the bar or the row and dropped focus on the page; the drawing toolbar now closes its
panel as it leaves without the person (`useIsPresent`) and the legend, which now holds which
settings are open, notices its indicator gone, and both hand focus to the plot (a two-tab probe
saw focus on the page's body for both before, and on the plot after). Its engine review found nothing. `pnpm check`, `pnpm build` and smoke on two workers (67 passed,
one skipped) passed after these.

A twenty-second round's UI review found three. The legend's settings and the drawing toolbar's
panel were dialogs without a name (Radix names one only through a title Arc does not offer); each
now carries its button's label (a probe found both by name). The catalog's Try again went with
the page it was on once the markets loaded, dropping focus; the workspace that replaces it now
gives the plot focus (read, not probed: the catalog fails only on the server). The check for
focus fallen to the page was written three ways, one of them missing a case; it is one
`focusFell` in `lib/focus.ts`. `pnpm check`, `pnpm build` and smoke on two workers (67 passed, one
skipped) passed after these.

A twenty-third round's UI review found four small ones. The chart's quiet buttons were said to
brighten for focus, but only the toolbox arrow did; one rule now brightens a legend name, a row's
actions and the arrow for the pointer, keyboard focus or an open panel (a probe saw the name go
from muted to the foreground color on Tab). The message toolbar's Copy reserved label widths an
icon-only group ignores, each message carried a `data-mine` nothing read, and the room switcher's
name repeated its visible "Choose a room". `pnpm check` and `pnpm build` passed; smoke on two workers passed 66
with one skipped, the phone run of the chat simulation waiting out its 120 seconds and passing
alone in 40. A twenty-fourth round's UI review found one: the message's pointer-leave
and blur handlers repeated "an open picker keeps the toolbar", which `activate` already holds
through `pickingRef`; they no longer do. `pnpm check`, `pnpm build` and smoke on two workers (67
passed, one skipped) passed after it.

A twenty-fifth round's UI review found two in the vendored controls the chart uses. A tool
category's menu moved its check to the picked tool while it faded out: Radix runs a pick
synchronously while the menu is still open, so the new value landed first. Arc's dropdown now
closes in the same update as the pick and shows what it showed while open until its exit ends (a
probe sampling every frame saw the check move during the fade before, and stay after; reopened,
the picked tool is checked). The button group's shortcut hints, new in the chart's tips (Esc,
Cmd/Ctrl Z), were mixed for Arc's inverted bubble and read at about 2.4:1 on the app's dark
tooltip; they read `--text-muted` now. `pnpm check`, `pnpm build` and smoke on two workers (67 passed, one
skipped) passed after these. The vendored review found that `UI-SOURCES.md`'s marker rule sent unmarked
corner changes to the corners entry, while five components record theirs in their own entries;
the rule names both places. The UI review found the dropdown taking its held items again as it opened,
which its render-time update already does, and the Charting record counting four of the button
group's changes the chart uses, which with the muted shortcut hints are five; the count is gone. A
twenty-seventh vendored review, reading the dropdown before that line went, found only the same
line, and nothing else. `pnpm check`, `pnpm build` and smoke on two workers (67 passed, one skipped)
passed after these.

The sweep then came back clean on the current code: the twenty-seventh UI review found nothing,
the twenty-first engine review found nothing (the chart files changed after it only in the UI
reviews' scope: the legend's and drawing toolbar's focus handling and `ChartHandle.focus`), and
the twenty-seventh vendored review found only the dropdown line already removed. Probes in rounds
10 to 27 ran against the dev server; where a fault could not be reached in a browser (the room's
and the catalog's load errors, a catch-up racing a page, an axis label near a pane boundary) the
fix rests on reading the code, as each round says.

A code review of the branch then found nine more. Indicator panes without their own format (MACD)
rounded to two decimals, so on a market priced near 0.1 every tick and legend value read "0" or
"-0": `formatValue` now keeps four significant digits below one, up to the study panes' eight
decimals (`STUDY_PRECISION`, moved beside it), and never signs a zero. The 201st drawing silently
dropped the oldest; a full chart (`drawingsFull`) now offers no tools, says so in their tips and
puts a picked tool down, and a draft finished as another tab fills the chart is not kept. Cmd K did
nothing (and the browser took it) while any `role="dialog"` was in the page, popovers and a
closing search included; Arc's dialogs and drawers now set `aria-modal`, and only an open modal
stops it. Join checked only that the name and password were given, so an over-limit one went to
the API and came back as a form-level refusal; both forms now share the limit checks beside their
fields. Every chart change wrote the whole stored chart, once per move of a dragged color, and
each write made the other tabs reparse it; saves now wait 400 ms, are written at once when the page
hides or the chart leaves, and give way to another tab's save that lands first. Each animated
frame hit-tested every drawing and then drew each again, both rebuilding its shape; a frame now
builds a shape once. Time ticks read a `Date` for every visible bar each frame (thousands at the
narrowest spacing); `TickCache` keeps each bar's tick until the step or the bars' times change,
with a `timesVersion` a live price does not bump. The room search's items lost their `useMemo`
(and `onDelete` was a new function each render); both are back, with `removeRoom` passed as is.
The alerts stream reached its half-second first retry by passing zero failures to
`reconnectDelay`; it now counts failures as the market and room streams do (a stream ending
without an event fails) and passes its quick delay. Unit tests cover the format, `drawingsFull`
and the cache; the end-to-end storage assertions now poll, as saves settle first. A probe on the
dev server saw Cmd K open the market search over the volume's settings popover, MACD on DOGE read
"-0.0002696", a 30-move color drag write storage none during and once after it settled, a chart
holding 200 drawings show its tools off ("Rectangle: up to 200 drawings") and still hold 200 after
a press, and Join refuse a 70-character password beside the field without a request. The faster
frames (shapes, ticks) rest on reading the code and the cache's unit test, not a measurement.
`pnpm check` and `pnpm build` passed; the first smoke run failed once on the phone project, where
a new storage poll read `settings` of a store not yet written and threw instead of retrying. With
the polls reading it optionally, smoke on two workers passed (67 passed, one skipped).

## Remaining risks

- Drawings live in one browser and stay after sign out on a shared computer, until an API store
  replaces `localStorage`.
- User-written indicators need a sandbox before they run (open decision); the study contract
  takes values computed elsewhere, but nothing runs such code yet.
- The volume profile recomputes its bins when the view moves, over the visible bars only; a
  profile over a fixed or session range would add its own options.
- Very long sessions keep every loaded bar in memory, as before.
- The chat simulation's end-to-end test (`chat-actions.spec.ts`, from the chat rooms work) waits
  up to 120 seconds for a simulated person to start typing. The simulation follows a script in
  time (`apps/api/src/mock/chat`), and someone types only in the seconds before a line, so a quiet
  stretch of the script outlasts the wait: three times in these rounds a run (desktop twice,
  phone once) waited it out and passed when run again. Neither the test nor the simulation is
  part of this change.
- If one of the two pinching fingers lifts while a third rests on the chart, the pinch carries on
  between the remaining two from its first span, so the zoom can jump once.

## Closing evidence (2026-11-30)

Every criterion is met, on the evidence above and with the chart's unit tests and `tests/e2e/terminal.spec.ts`, and
`lightweight-charts` is gone. Merged in #141.
CI run 46334988671 on `af5de04` (full scope) and Deploy run 46335381373 passed.
The chat simulation test above was made deterministic by #140. The pinch jump and the drawings
kept after sign out are in [technical debt](../tech-debt.md).
