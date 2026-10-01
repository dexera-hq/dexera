# Security and release boundaries

Owner: Dexera maintainers | Reviewed: 2026-10-01

The current stack uses synthetic health responses, loopback servers and no external credentials.
It has no account, transaction, wallet, signing or strategy execution capability.

## Requirements carried from the product specification

- Enforce ownership and authorization on the server for every private resource.
- Keep model output, retrieved content and strategy code outside signing and risk enforcement.
- Bound execution permissions by wallet, market, amount, loss, expiry and revocation.
- Reconcile uncertain submissions before retrying. A network timeout does not prove no order exists.
- Isolate untrusted code with measured CPU/memory/time and network/filesystem restrictions.
- Keep publication, subscription entitlement and execution permission as distinct states.
- Apply private-context minimization and explicit provider data policies to AI use.
- Preserve source, dataset and calculation versions; do not fabricate live data on failure.

These requirements are recorded for future implementation. They are not security guarantees
provided by the health scaffold. Their design and acceptance tests belong in later plans.

## Before enabling real funds

Notion requires reviewed signing/permissions, code isolation, tested caps/stop/reconciliation,
privacy and venue/legal feasibility. Production releases require explicit approval, a rollback
target and post-deployment evidence. CI/preview environments must never gain real signing access.

## Repository hygiene

Commit environment examples only. Avoid logging bodies, raw URLs, secrets, wallets, private trade
details or prompts. Review new dependency licenses and registry source before installation.
Pinned versions and lockfiles support reproducibility; they do not prove dependency safety.
Keep GitHub permissions minimal. Add provider-specific secret scanning and supply-chain policy
once real integrations and repository access policies are selected.
