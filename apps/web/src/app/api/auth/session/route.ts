import { createSession, deleteSession, isSessionRequest } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { failureResponse, json, noStore, unavailableResponse } from "@/lib/server/responses";
import { expiredSessionCookie, sessionCookie, sessionToken } from "@/lib/server/session";
import type { SignedIn } from "@/lib/web-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Verifies a code and stores the session token in an HttpOnly cookie. */
export const POST = apiRoute(
  { event: "auth_session_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isSessionRequest, async (body) => {
      const result = await createSession(await apiTransport(), body);
      if (!result.ok) return failureResponse(result);
      const { token, account, expires_at_ms, account_created } = result.data;
      const response = json<SignedIn>({ session: { account, expires_at_ms }, account_created });
      response.cookies.set(sessionCookie(token, expires_at_ms));
      return response;
    }),
);

/** Revokes the session, then clears the cookie. A failed revoke keeps the cookie for a retry. */
export const DELETE = apiRoute(
  { event: "auth_sign_out_unavailable", domain: "auth", sameOrigin: true },
  async () => {
    const token = await sessionToken();
    if (token) {
      const result = await deleteSession(await apiTransport(), token);
      // 401 means the API no longer knows the token: it is already signed out.
      if (!result.ok && result.status !== 401) {
        return unavailableResponse("auth", "auth_sign_out_rejected");
      }
    }
    const response = new NextResponse(null, { status: 204, headers: noStore });
    response.cookies.set(expiredSessionCookie);
    return response;
  },
);
