import { API_LIMITS, isAssistantRequest, requestAssistantReply } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { eventStream, failureResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Streams an assistant reply for the signed-in person. The session token never reaches scripts. */
export const POST = apiRoute(
  { event: "assistant_unavailable", domain: "assistant", sameOrigin: true },
  (request) =>
    withJson(
      request,
      isAssistantRequest,
      (body) =>
        withSession(async (token) => {
          const result = await requestAssistantReply(await apiTransport(), token, body, {
            signal: request.signal,
          });
          return result.ok ? eventStream(result.data) : failureResponse(result);
        }),
      API_LIMITS.assistant_body_bytes,
    ),
);
