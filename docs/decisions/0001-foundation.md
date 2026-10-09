# ADR 0001: Repository foundation

Owner: Dexera maintainers | Reviewed: 2026-10-08

Status: accepted for this scaffold by the repository setup request. The native Axum/Tokio
process is superseded by [ADR 0003](0003-cloudflare-hosting.md) and the beUI and Tailwind
defaults by [ADR 0004](0004-ui-library.md).

## Decision

Use a monorepo with Next.js App Router, React and strict TypeScript for web; Tailwind for styles;
Motion for animation; and beUI registry source as the default component foundation.
Use native Rust with Axum/Tokio for the initial backend. Always-on automation requirements
justify a backend boundary, while this task supplies health infrastructure only.

Use pnpm for JS workspace/dependency management and root commands. Cargo manages Rust.
Pin both runtimes and JS dependencies, and commit both lockfiles. Cargo dependency ranges resolve
through its committed lockfile. Biome covers JS/TS/JSON/CSS,
Prettier covers Markdown/YAML, rustfmt/Clippy cover Rust, and Playwright tests the built stack.
Node's test runner covers harness scripts and the small API client. Add a component-test tool
when an actual feature needs it. No task orchestrator or container daemon is required locally.

## Consequences

One command vocabulary works locally and in CI. Future product modules can be added in small
vertical slices. Rust hosting and background execution topology remain separate decisions;
this scaffold does not establish a Cloudflare deployment path.

The harness principles are a short agent map, local versioned context, executable checks and
inspectable runtime evidence. The [OpenAI article](https://openai.com/index/harness-engineering/)
motivates these principles. The concrete tools and boundaries here are sized to Dexera's scaffold.

## References

- [Next installation](https://nextjs.org/docs/app/getting-started/installation)
- [Motion accessibility](https://motion.dev/docs/react-accessibility)
- [beUI](https://beui.dev/)
- [pnpm workspaces](https://pnpm.io/workspaces)
