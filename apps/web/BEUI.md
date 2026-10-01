# beUI source

Owner: Dexera maintainers | Reviewed: 2026-10-01

Dexera uses [beUI](https://beui.dev/) as its default UI registry. beUI components
are checked-in source, with Motion as their animation dependency.

## Installed component

- Registry: `https://beui.dev/r/{name}.json`
- Item: [`@beui/button-base`](https://beui.dev/r/button-base.json)
- Inspected and installed: 2026-10-01
- Registry response SHA-256:
  `abc597b3f81b716858b6dcee481bc433259f50cbcd61f2011715171e4e3c839e`.
- Source author: Saurabh, as declared by the registry.
- Files: `src/components/motion/button/base.tsx`, `src/lib/ease.ts`,
  `src/lib/hooks/use-hover-capable.ts`, `src/lib/utils.ts`.

The initial `shadcn view` succeeded. `shadcn add` encountered an HTTP 403 from
the separate `ui.shadcn.com/r/colors/neutral.json` endpoint, so these four files
were copied directly from the inspected beUI registry item. The project already
declared its three dependencies: `clsx`, `motion`, and `tailwind-merge`.

Inspect and install additional components from this directory:

```sh
pnpm exec shadcn view @beui/<name>
pnpm exec shadcn add @beui/<name>
```

Review registry source and dependency changes before committing. Preserve
the included helpers. Apply layout and small visual changes with component
props and `className`; keep product composition outside registry files.

## Project integration

The application wraps Motion in `MotionConfig reducedMotion="user"`.
The registry button also checks reduced motion and hover capability itself.
The health check adds a visible keyboard focus ring and a 44-pixel minimum
target height through `className`. Registry behavior is unchanged; repository
formatting may change whitespace and import ordering.
