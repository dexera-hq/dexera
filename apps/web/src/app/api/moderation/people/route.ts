import { findPerson } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, onlyParams } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One person by username. */
export const GET = apiRoute(
  { event: "moderation_person_unavailable", domain: "chat" },
  async (request) => {
    const url = new URL(request.url);
    const username = url.searchParams.get("username");
    if (!onlyParams(url, ["username"]) || !username) return invalidRequest();
    return withSession(async (token) =>
      resultResponse(
        await findPerson(await apiTransport(), token, { username }, { signal: request.signal }),
      ),
    );
  },
);
