# R2 layout v1

All R2 object keys begin with `v1/` and are immutable. Foundation fixtures reserve:

```text
v1/raw/{source_id}/{yyyy}/{mm}/{dd}/{correlation_id}.json
v1/replay/{algorithm_version}/{market_snapshot_id}.json
v1/evidence/{evidence_id}.json
```

Corrections create a new object and use the versioned reference's `supersedes` field. Account IDs,
bucket IDs, and provider credentials never enter product contracts.
