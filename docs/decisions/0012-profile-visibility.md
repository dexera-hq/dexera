# ADR 0012: Opt-in public profile projection

Owner: Dexera maintainers | Reviewed: 2026-10-18

Status: accepted for the user's request on 2026-10-18.

## Context

The user requested a public/private profile control beside the Profile form. A local-only
switch would imply access control without enforcing it. The account and chat DTOs contain
fields unsuitable for an anonymous profile endpoint.

## Decision

Store a checked boolean on the account, private by default for both existing and new rows.
Only the authenticated owner can change it, with session ownership and expiration checked
atomically in the write. Accept only the strict boolean payload, never a caller's account id.

Publish a distinct minimal projection of username and optional avatar through a
case-insensitive indexed lookup that requires public visibility. Private, invalid and unknown
names return the same 404. The response cannot contain email, credentials or financial data.

The web page is dynamic and all upstream reads disable caching. API success and error
responses carry no-store; Next's development HTML requires revalidation. The side card
confirms only successful writes and preserves its last confirmed state on failure.

## Consequences

Publishing is an explicit opt-in and withdrawing blocks new page reads. A rename changes the
public URL. Already viewed copies, chat identities and the existing immutable avatar URLs
retain their previous visibility; this control does not revoke them. No wallet, trading,
financial-sharing or execution authority is added.

## Evidence

See the [profile visibility plan](../plans/completed/profile-visibility.md) for native tests,
local D1/browser verification, failure states and remaining production-validation limits.
