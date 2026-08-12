# R2 layout v1

Dexera stores batch evidence as immutable, content-addressed objects. D1 owns attempt metadata and
current pointers; R2 owns object bytes. The v1 key shapes are:

```text
v1/source/raw/{yyyy}/{mm}/{dd}/{sha256}
v1/source/audit/{yyyy}/{mm}/{dd}/{sha256}
v1/normalized/{yyyy}/{mm}/{dd}/{sha256}
v1/manifests/{yyyy}/{mm}/{dd}/{sha256}
```

The date partition is the UTC date of `created_at`. The final segment is the lowercase SHA-256 digest
from `content_hash`; the hash and `byte_length` cover the stored bytes after the declared `encoding`
has been applied. Media type is carried separately in `content_type`, so keys do not depend on file
extensions or vendor naming.

## Immutability and identity

Writing the same bytes to an existing key is an idempotent retry. Writing different bytes to an
existing key is an illegal overwrite. Corrections create new content-addressed objects and a new
manifest revision; changed object references and the new manifest point to their immediate
predecessors with `supersedes`.

A manifest ID is `manifest:sha256:{digest}`, computed from compact UTF-8 JSON for the complete
manifest with object keys sorted recursively and only `id` omitted. Array order is preserved. Object
keys, source-batch identity, revision, logical timestamps, licensing, retention, and supersession are
therefore identity-bearing. Persistence-attempt timestamps belong in the D1 ledger and must not make
retries produce a different manifest.

## Licensing and retention

`raw_payload` identifies permitted source bytes. If licensing includes `storage_not_permitted`, a
manifest must instead reference an `audit_record` produced by a stable licensed-safe audit profile.
An audit record contains provenance and validation evidence, never prohibited provider content.

Retention is either indefinite or bounded by an exact UTC expiry. A new manifest is invalid when its
logical creation time is at or after a referenced object's expiry. Existing immutable metadata does
not authorize continued retention; runtime expiry enforcement and deletion are separate concerns.

Fixtures contain synthetic licensed-safe data only. Keys and contracts must never contain account or
bucket IDs, provider credentials, secrets, public object URLs, production resource identifiers, or
vendor-supplied path segments.
