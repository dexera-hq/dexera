import { NextResponse } from "next/server";
import { expiredRedirect } from "@/lib/login";
import { lookUpSession } from "@/lib/server/account";
import { apiRoute } from "@/lib/server/request";
import { noStore } from "@/lib/server/responses";
import { expiredSessionCookie } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Pages send a request here (`EXPIRED_ROUTE`) when its session cookie held a token the API
 * refused. The token is checked once more and `expiredRedirect` decides: still refused, it is
 * cleared and sign in opens; valid again (signed in meanwhile in another tab), it goes back to
 * `next`; an outage opens sign in and keeps the cookie. The redirect is relative, so the browser
 * stays on the host it asked rather than Next's internal URL.
 */
export const GET = apiRoute(
  { event: "auth_expired_unavailable", domain: "auth" },
  async (request) => {
    const { to, clear } = expiredRedirect(
      await lookUpSession(),
      new URL(request.url).searchParams.get("next"),
    );
    const response = new NextResponse(null, { status: 303, headers: { Location: to, ...noStore } });
    if (clear) response.cookies.set(expiredSessionCookie);
    return response;
  },
);
