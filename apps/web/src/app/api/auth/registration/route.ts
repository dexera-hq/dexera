import { isRegistrationRequest, register } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { signedInResponse } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Signs up with an emailed code, a username and, while passwords are on, a password, and stores the session token in an
 * HttpOnly cookie. The Rust API checks the code, the username and the password.
 */
export const POST = apiRoute(
  { event: "auth_registration_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isRegistrationRequest, async (body) =>
      signedInResponse(await register(await apiTransport(), body)),
    ),
);
