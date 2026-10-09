# Frontend

Owner: Dexera maintainers | Reviewed: 2026-10-09

Use Next App Router and server components by default; put interaction in small client components.
Keep Rust-owned behavior behind the shared API client. Route handlers validate shape and origin,
bound requests and translate safe transport failures without exposing upstream internals.
In production the app runs on a Cloudflare Worker through OpenNext; see
[deployment](deployment.md). Use only Node APIs that OpenNext supports on Workers.

Follow the [import map](../../ARCHITECTURE.md). Do not add a second state/router/UI system for
an isolated feature. Choose state tooling when the first real interaction shows a need.

## Routes

| Route                            | Purpose                                                           |
| -------------------------------- | ----------------------------------------------------------------- |
| `/`                              | Waitlist landing page. The form validates but stores nothing yet. |
| `/sign-in`                       | Email code sign in and sign up (Arc `login-centered`)             |
| `/status`                        | API readiness check through the web proxy                         |
| `POST /api/auth/code`            | Sends a sign-in code                                              |
| `POST, DELETE /api/auth/session` | Verifies a code and sets the session cookie, or signs out         |
| `GET /api/health`                | API readiness (`/readyz`)                                         |

`src/lib/web-api.ts` is the contract of these routes: their paths, response types and guards,
shared by the handlers and the browser. Errors use the Rust API's `ErrorResponse` shape, so one
guard reads errors from either. Handlers validate request bodies with the guards generated from
the Rust contract (`isEmailCodeRequest`, `isSessionRequest`) rather than restating its limits.

`src/lib/server/api.ts` picks the API transport: `DEXERA_API_ORIGIN` locally, otherwise the
`API` service binding. State-changing routes are wrapped in `sameOriginRoute`, which requires an
`Origin` matching the `Host` header and turns transport or contract failures into a logged,
user-safe 503. The session token lives in the `__Host-dexera_session` HttpOnly cookie; scripts
never see it, and the server accepts only values matching the contract's `SessionToken`.

## UI, icons and theme

[Arc](https://uiarc.dev/) is the primary component library ([ADR 0004](../decisions/0004-ui-library.md)).
Before writing UI, read the vendored skill in `.claude/skills/arc/SKILL.md` (agents load it
automatically) and pick an Arc component or block. Install from `apps/web`:

```sh
pnpm exec shadcn view @uiarc/<id>
pnpm exec shadcn add @uiarc/<id>
```

Use another registry only for a specific pre-made component Arc lacks. Icons come only
from free Hugeicons (`@hugeicons/react`, `@hugeicons/core-free-icons`). Record installed source,
hashes and deliberate changes in [UI sources](../../apps/web/UI-SOURCES.md), and keep licence notices.
Prefer documented props, composition and `className` over editing registry internals.

The theme is black and white: `<html data-theme="dark" data-accent="neutral">`, Arc's
`foundation.css`, then `src/app/theme.css`. Use semantic tokens (`--background`, `--surface`,
`--foreground`, `--text-secondary`, `--border`, ...) rather than raw colors. Every style is a
CSS module on those tokens; `src/app/globals.css` only resets elements. There is no Tailwind: port
a Tailwind-based registry component to a CSS module ([ADR 0004](../decisions/0004-ui-library.md)).
Product name and description come from `src/lib/site.ts`. Copy is sentence case with no eyebrow labels and no em dashes.

## Motion and media

Motion comes from `motion/react`; Arc presets live in `src/components/arc/lib/motion-tokens.ts`.
The root provider respects reduced motion. Custom decorative motion must also honor reduced
motion and pointer/hover capability. Prefer transform/opacity; preserve keyboard operation,
visible keyboard focus, accessible labels and 44 pixel touch targets.

The landing background (`public/media/waitlist-*.mp4`) is encoded as a ping-pong: the clip plays
forward and then reversed, without repeating the turning frames, so the native `loop` reverses
smoothly with no seeking. A 1280px file serves viewports up to 960px and a 1920px file the rest.
The still image shows first, under reduced motion and with Save-Data; the video fades in once
it is playing. Rebuild the files from a new source clip with ffmpeg:

```sh
ffmpeg -i source.mp4 -an -filter_complex "[0:v]split[a][b];[b]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[r]trim=end_frame=<frames-2>,setpts=PTS-STARTPTS[rr];[a][rr]concat=n=2:v=1:a=0,format=yuv420p" -c:v libx264 -preset slow -crf 26 -movflags +faststart waitlist-1080.mp4
```

## Verification

Run TypeScript and build checks. The browser smoke suite covers desktop and a reduced-motion
phone: landing playback and waitlist states, the full email code sign in with cookie flags,
wrong codes, rate limits, delivery failure, cross-site refusal, sign out and the status page.
No charting or wallet library has been selected.
