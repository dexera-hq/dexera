import { actOnPlatform, isPlatformActionRequest } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { personParam, unknownPerson } from "@/lib/server/chat";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ person: string }> };

/** Suspends someone from chat, ends that, or gives them a role. */
export const POST = apiRoute<Context>(
  { event: "moderation_act_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const person = await personParam(context);
    if (!person) return unknownPerson();
    return withJson(request, isPlatformActionRequest, (body) =>
      withSession(async (token) =>
        resultResponse(
          await actOnPlatform(await apiTransport(), token, person, body, {
            signal: request.signal,
          }),
        ),
      ),
    );
  },
);
