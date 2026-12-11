import { getSession } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { expiredRedirect, type TokenCheck } from "@/lib/login";
import { apiTransport } from "@/lib/server/api";
import { logEvent } from "@/lib/server/log";
import { apiRoute } from "@/lib/server/request";
import { noStore } from "@/lib/server/responses";
import { expiredSessionCookie, sessionToken } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Checks the request's token once more; an outage is `unknown`, never `refused`. */
async function check(): Promise<TokenCheck> {
  const token = await sessionToken();
  if (!token) return "none";
  try {
    const result = await getSession(await apiTransport(), token);
    if (result.ok) return "valid";
    if (result.status === 401) return "refused";
    logEvent("auth_session_lookup_rejected", { status: result.status });
  } catch {
    logEvent("auth_session_lookup_unavailable");
  }
  return "unknown";
}

/**
 * Pages send a request here when its session cookie held a token the API refused. A token still
 * refused is cleared and sign in says the session ended; one valid again (signed in meanwhile in
 * another tab) goes back to `next`; an outage opens sign in and keeps the cookie. `expiredRedirect`
 * decides, and keeps `next` on the dashboard. The redirect is relative, so the browser stays on
 * the host it asked rather than Next's internal URL.
 */
export const GET = apiRoute(
  { event: "auth_expired_unavailable", domain: "auth" },
  async (request) => {
    const { to, clear } = expiredRedirect(
      await check(),
      new URL(request.url).searchParams.get("next"),
    );
    const response = new NextResponse(null, { status: 303, headers: { Location: to, ...noStore } });
    if (clear) response.cookies.set(expiredSessionCookie);
    return response;
  },
);
