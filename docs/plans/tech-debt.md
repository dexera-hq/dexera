# Technical debt and missing evidence

Owner: Dexera maintainers | Reviewed: 2026-10-01

| Item                          | Owner         | Trigger / next action                                                  |
| ----------------------------- | ------------- | ---------------------------------------------------------------------- |
| Remote checks and governance  | Maintainers   | Push/review foundation, inspect CI, configure required checks          |
| Released API compatibility    | Backend owner | Add breaking-change checks before publishing a stable contract         |
| Dependency and license policy | Maintainers   | Select repository scanners and allowed licenses before distribution    |
| Product quality evidence      | Feature owner | Add domain-specific fixtures and full browser paths with first feature |
| Runtime/hosting choice        | Maintainers   | Benchmark first workflow, durable jobs and provider workload           |

Open product choices belong in [open decisions](../decisions/open.md). These entries describe
missing evidence; they do not imply that a defect was observed in an implemented feature.
