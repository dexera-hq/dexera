import { changePassword, isPasswordChangeRequest } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, clientAddress, withJson } from "@/lib/server/request";
import { signedInResponse, withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Sets or changes the signed-in account's password. The API ends every session of the account,
 * and the one it starts instead replaces this browser's cookie. Not tied to the request's abort:
 * once sent, the new session should reach the browser.
 */
export const PUT = apiRoute(
  { event: "account_password_unavailable", domain: "account", sameOrigin: true },
  (request) =>
    withJson(request, isPasswordChangeRequest, (body) =>
      withSession(async (token) =>
        signedInResponse(
          await changePassword(await apiTransport(), token, {
            ...body,
            client: clientAddress(request),
          }),
        ),
      ),
    ),
);
