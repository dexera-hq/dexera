import {
  getProfileVisibility,
  isProfileVisibility,
  updateProfileVisibility,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const GET = apiRoute(
  { event: "profile_visibility_unavailable", domain: "auth" },
  (request) =>
    withSession(async (token) =>
      resultResponse(
        await getProfileVisibility(await apiTransport(), token, { signal: request.signal }),
      ),
    ),
);
export const PUT = apiRoute(
  { event: "profile_visibility_update_unavailable", domain: "auth", sameOrigin: true },
  (request) =>
    withJson(request, isProfileVisibility, (body) =>
      withSession(async (token) =>
        resultResponse(
          await updateProfileVisibility(await apiTransport(), token, body, {
            signal: request.signal,
          }),
        ),
      ),
    ),
);
