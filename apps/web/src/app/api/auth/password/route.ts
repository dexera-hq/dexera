import { createPasswordSession, isPasswordSessionRequest } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, clientAddress, withJson } from "@/lib/server/request";
import { signedInResponse } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Signs in with a username or address and a password, and stores the session token in an
 * HttpOnly cookie. The Rust API checks the password and limits attempts, and
 * refuses every request while passwords are off.
 */
export const POST = apiRoute(
  { event: "auth_password_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isPasswordSessionRequest, async (body) =>
      signedInResponse(
        await createPasswordSession(await apiTransport(), {
          ...body,
          client: clientAddress(request),
        }),
      ),
    ),
);
