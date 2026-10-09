# UI sources

Owner: Dexera maintainers | Reviewed: 2026-10-09

Dexera builds its interface from [Arc](https://uiarc.dev/) first. Another library is used only
when it has a specific pre-made component that Arc lacks. Icons come from the free
[Hugeicons](https://hugeicons.com/docs) set. Registry items are checked-in source; review a
registry item and its dependencies before installing it, and record it here.

## Arc (primary)

- Registry: `@uiarc` → `https://uiarc.dev/r/{name}.json`, configured in `components.json`.
- License: free items are MIT, copyright 2026 Elia Kuratli; the notice is kept in
  `src/components/arc/LICENSE`. Pro items need a licence and are not used.
- Installed on 2026-10-08 with `pnpm exec shadcn add` from `apps/web`. Registry response SHA-256:

| Item                | SHA-256 (first 16) | Files under `src/components/arc/`  |
| ------------------- | ------------------ | ---------------------------------- |
| `arc-foundation`    | `164a06f61891430f` | `foundation.css`                   |
| `arc-motion-tokens` | `986546df7241f610` | `motion-tokens.ts`, `lib/`         |
| `button`            | `a87bfc7182d4372c` | `button/`                          |
| `input`             | `6cf1b1f78bbfb29f` | `input/`                           |
| `otp-input`         | `607095b85bc09b4d` | `otp-input/`                       |
| `login-centered`    | `3fc5fde3daa0224f` | `blocks/login-centered/`           |
| `arc-skill`         | `be04592c024b22d3` | `.claude/skills/arc/` (repository) |

Install more items with `pnpm exec shadcn add @uiarc/<id>` from `apps/web`, then format.
Components use CSS modules and the semantic tokens from `foundation.css`, which the root layout
imports once. Dexera's own components and pages follow the same pattern; there is no Tailwind. `src/app/theme.css` sets Dexera's black and white values on those tokens.
Geist and Inter load from the `@fontsource-variable` packages, so builds fetch no remote fonts.

### Deliberate changes

Each change is marked with a `Dexera:` comment in the source.

- `blocks/login-centered`: `onRequestCode`, `onVerifyCode` and `onSignOut` connect the email
  code steps to the real API (the upstream simulation remains when they are omitted);
  `passkey` and `providers` hide passkeys and single sign-on until they exist; `productName`,
  `brand` and `initialAccount` brand the card and open it signed in; legal links render only when
  set; the mode switch is hidden once signed in; lucide icons are replaced by Hugeicons. Email
  validation uses `emailProblem` from `src/lib/email.ts`, the code expiry comes from the API's
  `expires_in_seconds`, and a reply to a request made before the person changed step is ignored.
- `input`: `hideLabel` keeps the label for assistive technology but hides it visually.

## Hugeicons (icons)

`@hugeicons/react` with `@hugeicons/core-free-icons` (MIT, stroke rounded style). Render icons
with `<HugeiconsIcon icon={Mail01Icon} size={16} strokeWidth={1.75} />`. Do not add
`lucide-react` or another icon set; replace icons in newly installed registry items.

## Other registries

None is installed. beUI's button was removed on 2026-10-09 with Tailwind
([ADR 0004](../../docs/decisions/0004-ui-library.md)). Before adding an item from another
registry, inspect it and its dependencies, port Tailwind classes to a CSS module on Arc's tokens,
and record its source, hash and changes here.

## Agent support

The Arc agent skill is vendored in `.claude/skills/arc/` (MIT) and the Arc MCP server is
declared in `.mcp.json`. The MCP server asks for an Arc account sign-in on first use; a free
account is enough. Never reconstruct Pro items.
