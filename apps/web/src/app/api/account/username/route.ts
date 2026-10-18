import { isUsernameUpdate, updateUsername } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const PUT = apiRoute(
  { event: "username_update_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isUsernameUpdate, (body) =>
      withSession(async (token) =>
        resultResponse(
          await updateUsername(await apiTransport(), token, body, { signal: request.signal }),
        ),
      ),
    ),
);
