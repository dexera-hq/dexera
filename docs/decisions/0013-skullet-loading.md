# ADR 0013: Skullet for loading states, built from source

Owner: Dexera maintainers | Reviewed: 2026-11-29

Status: accepted on 2026-11-29 by the owner's request to use [Skullet](https://skullet.lochie.me/)
everywhere, and to build an unreleased commit. An exception to [ADR 0004](0004-ui-library.md).

## Context

Loading states differed by feature: Arc skeletons, shimmering text, dashes, empty states and
nothing. Arc has a `skeleton`, so ADR 0004 alone would not allow another library for it. The owner
chose Skullet, which measures the real layout, so content replaces its skeleton in place.

The published `skullet@0.0.3` cannot be used. It stores the markup of everything it reveals in
`localStorage`, with attributes such as `aria-label` and `title` word for word, and stores it again
after `forgetShapes()`. The option that stops this, `remember`, is only on upstream's `main`. The
owner chose to build that commit over waiting for a release or using only its plain boxes.

## Decision

- Vendor upstream's own build of `8b17ed7dab74ab1ca388d61c2f146da8f2a4b4cb` in `vendor/skullet`,
  unmodified, as a workspace package. `scripts/skullet.mjs` rebuilds and compares it; the harness
  tests pin its hashes and that it generates no code and makes no requests.
- Only `components/loading` imports it; `pnpm check:architecture` rejects any other import. That
  setup turns `remember` off twice (provider and component) and `debug` off, as a URL could
  otherwise open an overlay over samples.
- One look: Arc's tokens, a pulse (opacity only; Skullet's shimmer repaints on the main thread),
  one radius and one crossfade.
- A skeleton waits 150 ms on a timer. Skullet holds back only later skeletons, not a first one.
- Samples are fixed filler words, never data: no amounts, dates or names.

## Consequences

Dexera ships code nobody has released: there are no security advisories or updates for it, so the
[debt tracker](../plans/tech-debt.md) has the exit. When a release includes `remember`, review it,
pin it exactly from npm and delete `vendor/skullet` and its script. Until then, read upstream's
changes before moving the commit. `vendor/skullet` repeats the web app's React version so that
both resolve to one copy; they change together.

It adds about 20 kB of gzipped script to dashboard pages. Skullet adds an inline script to
server-rendered skeletons; pages have no Content Security Policy today, and one added later must
pass its nonce to `LoadingProvider`. Content remounts when it replaces its skeleton and stays
observed, so live and stateful content uses `LoadingOverlay` or `LoadingValue` instead.
