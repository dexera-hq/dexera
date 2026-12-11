# ADR 0025: Session redirects and stale cookies

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: accepted on 2026-12-11 by the owner's request to send signed-in people straight to the
dashboard. Amends [ADR 0005](0005-email-code-auth.md): the sign-in page no longer shows a
signed-in state, and its passkey and single sign-on choices are gone.

## Context

The landing page showed to signed-in people, and signing in ended on a card with "Open the
dashboard" and "Sign out" that asked for one more click. A redirect needs to know about the
session, but checking a session is an API request, and the landing page is public: checking every
visit would spend a Worker-to-Worker request and a D1 read on people who have never signed in.

A session cookie can also outlive its session: a password change or a sign out elsewhere revokes
it on the server while the browser keeps it until it expires (30 days). A redirect that trusts
the cookie alone, followed by one that checks it, can send someone back and forth.

Next 16 renamed middleware to `proxy`, which runs only on Node.js. OpenNext for Cloudflare calls
Node.js middleware experimental and unmaintained; the Edge `middleware` file is deprecated.

## Decision

- **No proxy or middleware.** Server components decide, so the page that redirects never paints.
  The rules are pure functions in `apps/web/src/lib/login.ts`, unit tested.
- **The landing page checks presence only.** A well-formed `__Host-dexera_session` cookie
  redirects `/` to the dashboard without an API request. A visitor without one costs nothing new.
- **The sign-in and sign-up pages check the session** (`/login`, `/signup`), as the dashboard
  already did, through the per-request cached `sessionState`: a valid one goes to `next` or the
  dashboard. They are rare requests, so the check is cheap.
- **A refused cookie is cleared once.** When the API answers 401 for the cookie's token, the page
  sends the browser to `GET /api/auth/expired?next=…`. It checks the token again and:
  refused, clears the cookie and opens `/login?next=…&reason=expired`, where sign in says the
  session ended; valid again (signed in meanwhile), goes on to `next`; no answer, opens sign in
  and keeps the cookie. Sign in then shows, since an outage never redirects, so nothing loops.
  The route removes only a cookie the API refuses, so a link from another site cannot sign anyone
  out, and it is a GET because it is reached by redirects.
- **`next` stays on the dashboard.** `safeNext` accepts only a path on this site under
  `/dashboard`, without control characters, backslashes or a second slash, parsed against a fixed
  origin. Every redirect in this list passes through it.
- **No screen after signing in.** A successful sign in or sign up starts the navigation at once;
  the form shows a short welcome while the dashboard loads, with nothing to press.
- **Sign out is a full navigation** to `/login`, so nothing the dashboard held stays in memory.

## Consequences

Someone whose session was revoked elsewhere goes from the landing page to sign in once, told
their session ended; after that the landing page shows again. A request with a stale cookie
costs two session checks on that one visit. Signed-in visitors to `/` cost no API request; the
dashboard checks their session as before. The passkey and single sign-on buttons, which only said
they were unavailable, and the passkey sign-up preview are removed; WebAuthn or OAuth would come
back with a decision of their own.
