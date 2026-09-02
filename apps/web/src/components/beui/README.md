# BeUI source provenance

The runtime source in this directory was retrieved from the BeUI MCP registry on
2026-09-02. It is intentionally vendored so the application does not depend on a
component CLI or a runtime registry.

Registry components: `button`, `input`, `checkbox`, `tabs`, `tooltip`, `loader`,
`text-animation`, `popover`, `popover-morph`, `center-morph-modal`, `animated-toast-stack`,
`signup-form`, `morphing-search`, `command-palette`, `overflow-actions`,
`animated-sidebar`, and `table`.

Preview/demo files were excluded. Shared easing, touch, and hook modules were
deduplicated under `src/lib/beui`. Application adaptations are limited to typed
localization/accessibility inputs, router-compatible composition, strict
TypeScript compatibility, and the toast warning status.

These two vendor directories are excluded from first-party Oxlint and coverage
threshold accounting. They remain covered by TypeScript, production builds,
source-policy checks, and focused runtime/component tests.
