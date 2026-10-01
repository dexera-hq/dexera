# Frontend

Owner: Dexera maintainers | Reviewed: 2026-10-01

Use Next App Router and server components by default; put interaction in small client components.
Keep Rust-owned behavior behind the shared API client. Route handlers validate configuration,
bound requests and translate safe transport failures without exposing upstream internals.

Follow the [import map](../../ARCHITECTURE.md). Do not add a second state/router/UI system for
an isolated feature. Choose state tooling when the first real interaction shows a need.

## UI and motion

beUI is the default registry, configured in `apps/web/components.json`. It provides source files,
not a runtime package called `beui`. Inspect the component and its dependencies before adding:

```sh
pnpm exec shadcn view @beui/button-base --cwd apps/web
pnpm exec shadcn add @beui/button-base --cwd apps/web
```

Use existing named exports and helpers. Prefer composition and `className` over internal forks.
Document imported source and deliberate changes in [beUI provenance](../../apps/web/BEUI.md).
Retain upstream license notices.

Motion comes from `motion/react`. The root provider respects user reduced-motion preferences.
Custom decorative motion must also honor reduced motion and pointer/hover capability. Prefer
transform/opacity; preserve keyboard operation, visible focus, accessible labels and touch targets.
Tailwind tokens live with the root stylesheet. No remote fonts or assets are needed to build.

## Verification

Run TypeScript and build checks. Browser smoke exercises the real health proxy on desktop and
phone layouts with reduced motion. When product UI is added, expand tests to its keyboard,
loading, empty, error and small-screen paths. No charting or wallet library has been selected.
