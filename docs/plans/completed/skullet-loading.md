# Skullet loading states

Owner: Dexera maintainers | Reviewed: 2026-11-30

Status: completed, merged in #183. The owner chose to build an unreleased commit on 2026-11-29
([ADR 0013](../../decisions/0013-skullet-loading.md)).

## Objective

From the owner's request on 2026-11-29: use [Skullet](https://skullet.lochie.me/) for loading
states everywhere in the web app, consistently and without flicker. Every real wait for content
gets it; what a skeleton does not fit stays and is listed with its reason. Out of scope: the
settings page rework and the watchlists of #179, which are open elsewhere.

## Why not the published version

`skullet@0.0.3`, the latest published version, cannot meet our sign-out requirement.

- Every `<Skeleton>` and `SkeletonSuspense` that shows content saves it to `localStorage` under
  `skullet:shapes`, even without an `id` (a key is derived from the path and markup). A custom
  `skeleton` only stops it being drawn, not saved.
- Text is replaced with filler, but attributes are kept word for word, including `href`,
  `aria-label`, `title` and `data-*`. Ours hold account data, such as the equity waterfall's
  `aria-label` amounts, `signedMoney(...)` titles, trade ids and chat room names.
- `forgetShapes()` does not hold. The content saves again when it unmounts, and our sign-out is
  a client navigation (`router.replace`), so it unmounts after the call. A shape over 20,000
  characters is kept in memory only.
- `remember={false}` was added in upstream #39 (2026-11-25) and is not in any published version.

Observed in Chromium with made-up values, under a strict CSP:

| Build                                        | Signed in | After `forgetShapes()` | After unmount | Next account's DOM | DOM after reload |
| -------------------------------------------- | --------- | ---------------------- | ------------- | ------------------ | ---------------- |
| 0.0.3 `<Skeleton>`                           | stored    | clear                  | stored again  | exposed            | exposed          |
| 0.0.3 `<Skeleton skeleton>`                  | stored    | clear                  | stored again  | clear              | clear            |
| 0.0.3 `SkeletonBox` only                     | clear     | clear                  | clear         | clear              | clear            |
| `main` at `8b17ed7`, default                 | stored    | clear                  | stored again  | exposed            | exposed          |
| `main` at `8b17ed7`, provider `remember` off | clear     | clear                  | clear         | clear              | clear            |

Upstream: [#17](https://github.com/lochie/skullet/issues/17) (open), with a fix proposed in
[#36](https://github.com/lochie/skullet/pull/36) (open).

## Other checks

| Check            | Result                                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Version          | 0.0.3, published 2026-10-31, MIT, one maintainer, no runtime dependencies                                              |
| Install scripts  | None                                                                                                                   |
| Source match     | All 28 `dist` files are byte for byte a rebuild of the `skullet@0.0.3` tag                                             |
| Provenance       | Registry signature verifies; no attestation, unsigned tag                                                              |
| Network and eval | No `eval` or `new Function` in the React bundle; grep of the built bundle only, not run on Workers                     |
| Size             | React entry and core, with React external: 56,047 bytes minified, 19,777 gzipped                                       |
| CSP              | The app sets none on pages today. The server-rendered script carries the nonce; no violation under a nonce-only policy |
| Samples          | In the loading DOM, `inert`, `aria-hidden` and unselectable                                                            |
| Layout           | Wrappers do not pass on height (upstream #10), so full-height panels need care                                         |
| Remounting       | Content remounts on reveal (upstream #9); subscriptions and `AnimatedCounter` must not sit inside                      |

## Inventory

Waits found by reading `apps/web/src`. The app ships one theme (dark); there is no `loading.tsx`
and no Suspense boundary.

| Wait                                            | Shows today                                                   | Should show                                          |
| ----------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| Portfolio, first load (`portfolio.tsx`)         | "Loading portfolio…" and three Arc skeletons, unlike the page | Skeleton of the toolbar, chart, positions and trades |
| Portfolio, period, search and filter changes    | Keeps the page, with an "Updating" caption                    | Unchanged                                            |
| Portfolio, stream and reconnecting              | Keeps the last snapshot, with a notice                        | Unchanged                                            |
| Alerts (`alerts-panel.tsx`)                     | Three Arc skeletons, each labelled "Loading alerts"           | Skeleton rows, announced once                        |
| Notifications (`notifications-panel.tsx`)       | The empty state: loading and none look the same               | Skeleton rows; empty only once loaded                |
| Alert market names (catalog)                    | Falls back to the instrument id until the catalog loads       | Inside the rows' skeleton                            |
| Quote (`market-header.tsx`)                     | "–" for price, change and statistics until the first tick     | Skeleton of the values; "–" if none arrives          |
| Chart, first load and market or interval change | "Loading chart" shimmer text over an empty plot               | Skeleton columns laid over the plot                  |
| Chart, older candles                            | Keeps the plot                                                | Unchanged                                            |
| Room messages (`room-conversation.tsx`)         | "Loading messages" shimmer text                               | Skeleton messages, resting on the bottom             |
| Room, earlier messages                          | Keeps messages; the button is pending                         | Unchanged                                            |
| Room directory (`room-search.tsx`)              | "Loading rooms" as an empty result                            | Skeleton rows; the search field stays usable         |
| Market search (`market-search.tsx`)             | Catalog already loaded with the page                          | No wait                                              |
| Profile pictures (`avatar.tsx`)                 | Empty until loaded, then fades in; initials if it fails       | Skeleton circle of the same size                     |

## Exceptions

| Left alone                                                          | Reason                                                                                                                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chart canvas while it streams                                       | Content already shown; its first load has a skeleton                                                                                                                                       |
| Route navigation and the session check                              | A `loading.tsx` would put a skeleton over the page being left, and stream the page, turning its server redirect to sign in into a client one. No account UI shows before access is decided |
| Filters and periods of the portfolio                                | The current page stays, with its "Updating" caption                                                                                                                                        |
| Era's replies, reasoning and tool steps                             | Streamed text with its own live state                                                                                                                                                      |
| Typing indicators, toasts, connection badges                        | Status, not content                                                                                                                                                                        |
| Button pending states (sign in, rooms, alerts, status check, retry) | Actions; the button says so                                                                                                                                                                |
| Market logos                                                        | Static, sized SVG files                                                                                                                                                                    |
| Landing page still and video                                        | The still shows first by design                                                                                                                                                            |
| `LoginRedirect`                                                     | Leaves the page; nothing will arrive                                                                                                                                                       |

## Acceptance criteria

- One provider holds the theme (Arc tokens), animation, radius and reveal; no feature variants.
- Nothing is in `skullet:shapes` while signed in, after sign-out or after an account switch.
- Fast responses show no skeleton; reveals move nothing; refetches keep content.
- Failures show the error state, never a sample. Samples hold no account data.
- Live updates are no slower with Skullet mounted.
- Browser tests catch a flash, a shift and a stored shape, on desktop and phone.

## Steps

- [x] Review the package, reproduce the privacy claims, take the inventory.
- [x] Owner's decision: build an unreleased commit.
- [x] ADR 0013, ADR 0004, UI sources, vendored build, shared setup.
- [x] Every wait in the inventory, frontend guide rule, browser tests, measurements.
- [x] Review and merge (#183).

## Changed along the way

- The 150 ms hold is a timer. A CSS delay ran out while React rendered a response that had arrived
  in 8 ms, so the skeleton flashed.
- The first privacy test passed with remembering on: the portfolio is too long for Skullet to
  store. It now uses short lists (an alert with a message, notifications) and client navigation.
- A `file:` dependency made pnpm reinstall before every script; it is a workspace package.
- Found and fixed: notifications said "You're all caught up" and alerts counted 0 while loading, and
  failed notifications read as empty.

## Validation

Run on 2026-11-29 on macOS:

- `pnpm check`, `pnpm build` and `pnpm check:bundles`: pass.
- `CI=1 pnpm smoke --workers=2`: 114 passed. With five workers on a machine under heavy load,
  `alerts` and the sign-out test failed at times, on the base commit as well (6 of 72 runs there, 10
  of 72 here); at two workers `alerts` passed 20 of 20.
- `node scripts/skullet.mjs --write`: the same bytes as a separate rebuild.
- The OpenNext Worker in `workerd`, against the local API: server-rendered skeleton, no page or
  hydration errors, both themes. Unexplained 404 console messages appeared there and not under
  `next start`.
- Mutations: each of remembering on, no hold, shorter quote values and a wrong sample height fails
  its test. Either of the two `remember` settings alone keeps anything from being stored.

Cumulative layout shift, before and after:

| Page                     | Before | After  |
| ------------------------ | ------ | ------ |
| Terminal, desktop, slow  | 0.0480 | 0.0005 |
| Terminal, desktop, fast  | 0.0480 | 0.0001 |
| Terminal, phone, slow    | 0.0650 | 0      |
| Portfolio, desktop, slow | 0.0001 | 0.0001 |
| Portfolio, phone, slow   | 0.0019 | 0.0019 |

Live updates in the terminal, main-thread seconds per 20 s (median and range of six runs, the two
builds alternated):

| Build   | Desktop             | Phone               |
| ------- | ------------------- | ------------------- |
| Before  | 1.071 (0.926-1.129) | 0.242 (0.125-0.259) |
| Skullet | 0.972 (0.966-0.995) | 0.258 (0.126-0.290) |

No difference beyond noise.

## Remaining risks

- Unreleased code without advisories; the exit is in the [debt tracker](../tech-debt.md).
- Chromium only: Safari, Firefox and real screen readers were not tried.
- A list longer or shorter than its three sample rows still changes height when it arrives.
- With JavaScript slow to load, a server-rendered skeleton shows after one second.

## Closing evidence (2026-11-30)

Every criterion is met, on the evidence above and with `tests/e2e/loading.spec.ts`, the `pnpm check:architecture` rule and
the measurements above. The live update measurement was not repeated.
CI run 46334988671 on `af5de04` (full scope) and Deploy run 46335381373 passed.
Telling others who work on the web UI is not recorded in the repository; the watchlists (#179),
merged later, use the shared loading setup. Untested browsers and screen readers are in
[technical debt](../tech-debt.md).
