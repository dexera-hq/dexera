# Skullet loading states

Owner: Dexera maintainers | Reviewed: 2026-11-29

Status: **blocked before adoption**. Nothing is installed and no app code has changed.

## Objective

From the owner's request on 2026-11-29: use [Skullet](https://skullet.lochie.me/) for loading
states everywhere in the web app, consistently and without flicker. Every real wait for content
gets it; what a skeleton does not fit stays and is listed with its reason. Out of scope: the
settings page rework and the watchlists of #179, which are open elsewhere.

## Blocker: remembered shapes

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

## Decision needed

1. **Wait for the next release with `remember`** (recommended): then pin it, set
   `remember={false}` once on the provider, and test that nothing is stored.
2. Adopt an unreleased commit from source. It works, but ships code no one has released and
   needs its own build and update policy.
3. Use only `SkeletonBox` from 0.0.3. It stores nothing, but every skeleton is drawn by hand and
   nothing is measured, which gives up what Skullet is for.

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
| Not yet checked  | Next 16.4 and OpenNext build, Workers runtime, hydration in the app, layout shift, observer cost on live updates       |

## Inventory

Waits found by reading `apps/web/src`. The app ships one theme (dark); there is no `loading.tsx`
and no Suspense boundary.

| Wait                                            | Shows today                                                   | Should show                                            |
| ----------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------ |
| Dashboard layout (session)                      | Nothing until the server answers                              | Nothing new: it decides access, so no account UI first |
| `/dashboard/terminal` navigation                | The previous page until the catalog loads                     | Route skeleton of the terminal                         |
| `/dashboard/portfolio` navigation               | The previous page until the server answers                    | Route skeleton of the portfolio                        |
| Portfolio, first load (`portfolio.tsx`)         | "Loading portfolio…" and three Arc skeletons, unlike the page | Skeleton of the toolbar, chart, positions and trades   |
| Portfolio, period, search and filter changes    | Keeps the page, with an "Updating" caption                    | Unchanged                                              |
| Portfolio, stream and reconnecting              | Keeps the last snapshot, with a notice                        | Unchanged                                              |
| Alerts (`alerts-panel.tsx`)                     | Three Arc skeletons, each labelled "Loading alerts"           | Skeleton rows, announced once                          |
| Notifications (`notifications-panel.tsx`)       | The empty state: loading and none look the same               | Skeleton rows; empty only once loaded                  |
| Alert market names (catalog)                    | Falls back to the instrument id until the catalog loads       | Inside the rows' skeleton                              |
| Quote (`market-header.tsx`)                     | "–" for price, change and statistics until the first tick     | Skeleton of the values; "–" if none arrives            |
| Chart, first load and market or interval change | "Loading chart" shimmer text over an empty plot               | Exception below                                        |
| Chart, older candles                            | Keeps the plot                                                | Unchanged                                              |
| Room messages (`room-conversation.tsx`)         | "Loading messages" shimmer text                               | Skeleton messages, resting on the bottom               |
| Room, earlier messages                          | Keeps messages; the button is pending                         | Unchanged                                              |
| Room directory (`room-search.tsx`)              | "Loading rooms" as an empty result                            | Skeleton rows; the search field stays usable           |
| Market search (`market-search.tsx`)             | Catalog already loaded with the page                          | No wait                                                |
| Profile pictures (`avatar.tsx`)                 | Empty until loaded, then fades in; initials if it fails       | Skeleton circle of the same size                       |

## Exceptions

| Left alone                                                          | Reason                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Chart plot                                                          | A canvas sized by its own engine; a measured skeleton has no content |
| Era's replies, reasoning and tool steps                             | Streamed text with its own live state                                |
| Typing indicators, toasts, connection badges                        | Status, not content                                                  |
| Button pending states (sign in, rooms, alerts, status check, retry) | Actions; the button says so                                          |
| Market logos                                                        | Static, sized SVG files                                              |
| Landing page still and video                                        | The still shows first by design                                      |
| `LoginRedirect`                                                     | Leaves the page; nothing will arrive                                 |

## Acceptance criteria

- One provider holds the theme (Arc tokens), animation, radius and reveal; no feature variants.
- Nothing is in `skullet:shapes` while signed in, after sign-out or after an account switch.
- Fast responses show no skeleton; reveals move nothing; refetches keep content.
- Failures show the error state, never a sample. Samples hold no account data.
- Live updates are no slower with Skullet mounted.
- Browser tests catch a flash, a shift and a stored shape, on desktop and phone.

## Steps

- [x] Review the package, reproduce the privacy claims, take the inventory.
- [ ] Owner's decision on the blocker.
- [ ] ADR 0012, ADR 0004, `UI-SOURCES.md`, dependency pinned exactly, shared setup.
- [ ] Replace each wait in the inventory; remove Arc's skeleton where nothing uses it.
- [ ] Frontend guide rule, browser tests, measurements, PR.

## Validation

Run on 2026-11-29, in a scratch directory outside the repository: `npm pack skullet@0.0.3`,
`npm audit signatures`, a rebuild of the tag compared with `cmp`, esbuild for the size, and a
Playwright 1.65.1 script against the published build and `main`. `pnpm check`, `pnpm build` and
`pnpm smoke` have not been run: no code changed.
