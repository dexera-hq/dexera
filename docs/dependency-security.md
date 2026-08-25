# Dependency and repository security

## Automated updates

Dependabot checks the pnpm workspace and GitHub Actions every Monday at 06:00 Europe/Paris.
Production and development dependency patch/minor releases are grouped separately, and compatible
Action patch/minor releases are grouped together. Major and security updates stay in individual pull
requests for explicit review. Version updates are limited to five open pnpm pull requests and three
open Actions pull requests; security updates are not auto-merged or delayed by the weekly schedule.

Dependabot applies a three-day cooldown to ordinary version updates. The packages listed under
`minimumReleaseAgeExclude` in `pnpm-workspace.yaml` are also excluded from that cooldown because the
Cloudflare types and coordinated TanStack Query packages sometimes need prompt, version-aligned
adoption. For local dependency resolution, pnpm 11 retains its default one-day minimum release age,
with only the exact package versions committed to `minimumReleaseAgeExclude` bypassing that delay.
Review those entries whenever their aligned upgrade lands, and remove obsolete entries rather than
broadening them to permanent version ranges.

GitHub's current [Dependabot support matrix](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#package-ecosystem-) documents pnpm through v10, while this repository requires pnpm 11. Keep the pnpm updater configured and inspect its first run after changes to the package manager or lockfile format. If GitHub reports an unsupported pnpm feature, retain Dependabot alerts, the CI audit, and Actions updates; record the upstream limitation in the pull request and do not downgrade pnpm or introduce a third-party updater solely to bypass it. Pnpm's [supply-chain guidance](https://pnpm.io/supply-chain-security#delay-dependency-updates) documents the pnpm 11 one-day release-age default.

## Vulnerability gate and exceptions

Run `pnpm audit:dependencies` to check the committed lockfile. CI fails closed on malformed audit
responses, registry failures, and high or critical advisories. Lower severities remain visible in the
audit output but do not fail the build.

An advisory may be temporarily excepted only when no safe upstream resolution exists. Add one object
to `.github/dependency-audit-exceptions.json` with exactly these fields:

```json
{
  "ghsaId": "GHSA-2345-6789-cfgh",
  "package": "affected-package",
  "owner": "@responsible-team-or-user",
  "rationale": "Why accepting this specific advisory is temporarily safer than the alternatives.",
  "approvedOn": "2026-08-25",
  "expiresOn": "2026-09-24"
}
```

The exception must match the exact GHSA and package, name an accountable owner, explain the decision,
and expire no more than 30 calendar days after approval. CI rejects expired, duplicate, malformed,
mismatched, and unused entries. Renewing an exception requires a fresh review of the upstream status
and a new bounded approval window; never suppress a severity class or all unfixable advisories.

## GitHub Actions and deployment trust boundary

Every external Action is pinned to a reviewed full commit SHA with a release comment. Dependabot keeps
those pins maintainable. Once these pins are on `main`, a repository administrator must set the
Actions policy to selected Actions only, require full-length SHA pins, and allow exactly:

- `actions/cache`
- `actions/checkout`
- `actions/download-artifact`
- `actions/setup-node`
- `actions/upload-artifact`
- `pnpm/action-setup`

Keep the default workflow token read-only and unable to approve pull requests. Dependabot alerts and
security updates are enabled. The `production` environment accepts only `main`; pull-request CI has no
production secrets, write permission, remote migration path, or production environment access.
Deployment accepts only a successful `push` CI run from this repository on `main`, downloads the named
artifact from that exact run, validates its commit SHA and checksums, and checks out the validated SHA.

## Merge governance

This private repository currently belongs to a GitHub Free organization. GitHub reports rulesets and
private-repository branch protection as unavailable, so these requirements are a manual merge policy
rather than platform-enforced protection:

- Use squash merge with a Conventional Commit pull-request title.
- Require successful `dependency-audit`, `check`, `e2e`, and `pull-request-title` checks.
- Require one approval from someone other than the author and renew that approval after substantive
  changes.
- Do not push directly or force-push to `main`, and do not delete `main`.

After an organization plan upgrade, protect `main` with those four required statuses, one approving
review, stale-review dismissal, and force-push/deletion prevention. Do not claim these controls are
enforced until the repository settings confirm they are active.
