# ADR 0009: R2 for profile pictures

Owner: Dexera maintainers | Reviewed: 2026-10-10

Status: accepted on 2026-10-10 by the owner's request to move pictures to R2 file storage.

## Context

Chat shows each author's profile picture. The first version kept pictures as base64 text in D1,
which spends database size and row reads on bytes the database never queries. The owner asked
for pictures in R2. Uploading and changing them moves to a settings page later; the chat only
shows them.

## Decision

- The API binds the `dexera-pictures` R2 bucket as `PICTURES` and stores each picture under
  `avatars/<id>` with its content type. D1 keeps only which picture an account shows
  (`accounts.avatar_id`), so chat reads authors' pictures in the same query as their usernames.
- Every upload gets a new id: the object is written first, then the account points at it, then
  the replaced object is deleted. A picture's address therefore never changes what it shows and
  browsers may cache it for good. A picture no account shows is never served, even if deleting
  its object failed.
- The API still validates every picture (PNG, JPEG or WebP by leading bytes, at most 64 KiB) and
  checks the bytes again when serving them, with `nosniff` and a sandboxing policy. Pictures are
  served only to signed-in people, through the web Worker; the bucket has no public access.
- `PUT` and `DELETE /v1/account/avatar` and `GET /v1/avatars/{id}` are account routes, ready for
  the settings page. Picture storage has its own outage (`pictures_unavailable`).
- The deploy script creates the bucket on the first deployment; local development and the smoke
  suite use Wrangler's local R2 beside the local D1.

## Consequences

The deploy token needs R2 edit access. An object whose delete failed stays in the bucket
unserved; nothing sweeps such orphans yet (they are logged as `avatar_object_orphaned`).
Serving a picture costs one D1 read and one R2 read, which browser caching keeps rare.

## References

- [R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/)
