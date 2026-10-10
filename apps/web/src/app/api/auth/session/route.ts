import { createSession, deleteSession, isSessionRequest } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { noContent, unavailableResponse } from "@/lib/server/responses";
import { expiredSessionCookie, sessionToken, signedInResponse } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Signs in with an emailed code and stores the session token in an HttpOnly cookie. */
export const POST = apiRoute(
  { event: "auth_session_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isSessionRequest, async (body) =>
      signedInResponse(await createSession(await apiTransport(), body)),
    ),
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
    const response = noContent();
    response.cookies.set(expiredSessionCookie);
    return response;
  },
);
