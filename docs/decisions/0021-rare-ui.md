# ADR 0021: Rare UI where it is preferred over Arc

Owner: Dexera maintainers | Reviewed: 2026-12-08

Status: accepted on 2026-12-08 by the owner's request for more of [Rare UI](https://rareui.com) in
the app. Amends the "Arc first" rule of [ADR 0004](0004-ui-library.md) for the places below. This
is the one statement of when Rare UI wins; AGENTS.md, the frontend guide and the Arc skill notes
point here.

## Decision

Rare UI takes precedence over Arc for:

- **Toasts.** Every toast is Rare UI's `toast` (on Sonner), shown through `components/toast`
  (`showToast`, `dismissToast`) or `useOutcome`, replacing Arc's `toast-stack`.
- **The dashboard sidebar.** Its sections are Rare UI's `bounce-sidebar`, replacing Rare UI's
  `hook-sidebar`.
- **The assistant's working states.** What Era is doing is Rare UI's `ai-status`, the evidence it
  gathered is its `web-search`, and the answer is its `streaming-response`.
- **Any other Rare UI component that clearly improves a real place in Dexera.** Use it when a
  place needs it, never to fill a catalogue.

Everywhere else Arc stays first, and another registry is still only for a pre-made component that
neither has. Rare UI items are ported, never installed as a package: Tailwind becomes a CSS module
on Arc's semantic tokens, icons are free Hugeicons, every animation has a reduced-motion branch,
corners stop at 10px, weights stay regular and medium, and keyboard and screen-reader behavior is
at least Arc's. Each file keeps its copyright header, `components/rare/LICENSE` stays, and the
README keeps a visible link to rareui.com. Paid or pro Rare UI items are never reconstructed.

## Consequences

Features never import a Rare UI vendor component for toasts: `scripts/check-architecture.mjs`
allows `components/rare/toast` only from `components/toast`, and `sonner` only from
`components/rare/toast`. Sonner (2.0.8) and figma-squircle (1.1.0) are the toast's only new
dependencies; the other ports use Motion, already a dependency. Each port's registry source, hash
and deliberate changes are in [UI sources](../../apps/web/UI-SOURCES.md).
