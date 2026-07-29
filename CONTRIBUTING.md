# Contributing

Read [AGENTS.md](./AGENTS.md) before making changes. Use a short-lived branch and a pull request
linked to its GitHub issue. Keep commits focused, use Conventional Commits, and run `pnpm format`
after each meaningful edit. Run the complete `pnpm run ci` gate before requesting review.

Dependency and toolchain versions are intentionally frozen in `toolchain-policy.json`. Do not add
routine version bumps or automated update schedules. A version change needs explicit scope, upstream
support evidence, compatibility testing, lockfile review, and a passing `pnpm run ci`.

Architecture changes require an accepted Notion ADR linked from the pull request. Executable work
belongs in GitHub Issues; Notion remains the source of architecture and product context.

Files under `contracts/generated` are generated source. Edit the versioned OpenAPI or JSON Schema
inputs, run `pnpm contracts:generate`, and commit source and generated changes together. Never edit
generated artifacts manually. D1 migrations become append-only after use in production.

Do not commit credentials, realistic secrets, production identifiers, licensed provider payloads,
or user data. `.env.example` and package-level examples contain variable names only.
