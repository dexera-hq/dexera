# Repository guidance

- Use Node.js 24 and pnpm 11. Run `pnpm check` before handing off changes.
- Keep runtime infrastructure on Cloudflare. The frontend targets Pages; backend code targets Workers; relational data uses D1 and object storage uses R2.
- Keep production observability Cloudflare-native. Use structured, allowlist-only custom logs with correlation IDs, never log sensitive data, and keep tracing and external log exports disabled unless explicitly approved.
- Generate D1 migrations with Drizzle and commit the generated SQL. Never apply remote migrations from a pull request.
- For every D1 column whose valid values form a finite application-defined set, encode that domain in the Drizzle schema for type inference and enforce it in SQLite with a named SQL `CHECK` constraint. Never rely only on a TypeScript type assertion.
- Keep shared request, response, validation, and finite-domain definitions in `@dexera/contracts`. Runtime-validate data at every trust boundary—including Hono request inputs, first-party responses before they reach caches or SSR routing, and external or service-binding responses—and fail closed on malformed data. Type assertions and caller-selected generic response types are not validation; keep user-facing validation text in localization files rather than shared schemas.
- Use Oxlint and Oxfmt instead of ESLint and Prettier.
- Prefer existing shadcn components for application-level UI primitives whenever an appropriate component exists. Build domain-specific compositions from those primitives; native elements are acceptable inside component implementations or when shadcn has no suitable equivalent. Add shadcn components through the configured registry only when the task requires them, and use Motion for animations and transitions.
- Use the HugeIcons MCP to discover UI icons. Render them with `@hugeicons/react` and import icon data only from `@hugeicons/core-free-icons`; do not use paid or pro HugeIcons packages or other icon libraries. Keep bespoke SVGs only for non-icon graphics such as procedural loaders and visual effects.
- Use Conventional Commits.
