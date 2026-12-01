import { setBlocked } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { personParam, unknownPerson } from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ person: string }> };

/** Blocks someone. */
export const PUT = apiRoute<Context>(
  { event: "chat_block_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const person = await personParam(context);
    if (!person) return unknownPerson();
    return withSession(async (token) =>
      emptyResponse(
        await setBlocked(await apiTransport(), token, person, true, { signal: request.signal }),
      ),
    );
  },
);

/** Unblocks someone. */
export const DELETE = apiRoute<Context>(
  { event: "chat_unblock_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const person = await personParam(context);
    if (!person) return unknownPerson();
    return withSession(async (token) =>
      emptyResponse(
        await setBlocked(await apiTransport(), token, person, false, { signal: request.signal }),
      ),
    );
  },
);
