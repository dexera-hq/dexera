import { isPasswordResetRequest, resetPassword } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { signedInResponse } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Resets a forgotten password with an emailed code and stores the new session token in an
 * HttpOnly cookie. The Rust API checks the code, ends every other session and refuses every
 * request while passwords are off.
 */
export const POST = apiRoute(
  { event: "auth_reset_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isPasswordResetRequest, async (body) =>
      signedInResponse(await resetPassword(await apiTransport(), body)),
    ),
);
