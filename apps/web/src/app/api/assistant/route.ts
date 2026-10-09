import { isAssistantRequest, requestAssistantReply } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { sameOriginRoute, withJson } from "@/lib/server/request";
import { eventStream, failureResponse, UNAVAILABLE, unauthenticated } from "@/lib/server/responses";
import { sessionToken } from "@/lib/server/session";
import { ASSISTANT_BODY_BYTES } from "@/lib/web-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Streams an assistant reply for the signed-in person. The session token never reaches scripts. */
export const POST = sameOriginRoute(
  "assistant_unavailable",
  (request) =>
    withJson(
      request,
      isAssistantRequest,
      async (body) => {
        const token = await sessionToken();
        if (!token) return unauthenticated();
        const result = await requestAssistantReply(await apiTransport(), token, body, {
          signal: request.signal,
        });
        return result.ok ? eventStream(result.data) : failureResponse(result);
      },
      ASSISTANT_BODY_BYTES,
    ),
  UNAVAILABLE.assistant,
);
