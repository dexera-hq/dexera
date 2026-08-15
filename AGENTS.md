# Repository guidance

- Use Node.js 24 and pnpm 11. Run `pnpm check` before handing off changes.
- Keep runtime infrastructure on Cloudflare. The frontend targets Pages; backend code targets Workers; relational data uses D1 and object storage uses R2.
- Generate D1 migrations with Drizzle and commit the generated SQL. Never apply remote migrations from a pull request.
- Use Oxlint and Oxfmt instead of ESLint and Prettier.
- BeUI is available through the `@beui` shadcn registry and the connected MCP. Do not add components or make visual-design decisions unless the task asks for them.
- Use Conventional Commits.
