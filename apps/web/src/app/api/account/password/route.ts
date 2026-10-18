import { isPasswordUpdate, updatePassword } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, clientAddress, withJson } from "@/lib/server/request";
import { signedInResponse, withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const PUT = apiRoute(
  { event: "password_update_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isPasswordUpdate, (body) =>
      withSession(async (token) =>
        signedInResponse(
          await updatePassword(
            await apiTransport(),
            token,
            { ...body, client: clientAddress(request) },
            { signal: request.signal },
          ),
        ),
      ),
    ),
);
