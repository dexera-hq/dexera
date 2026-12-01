import { getBlocks } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The people the person blocked. */
export const GET = apiRoute(
  { event: "chat_blocks_unavailable", domain: "chat" },
  async (request) => {
    return withSession(async (token) =>
      resultResponse(await getBlocks(await apiTransport(), token, { signal: request.signal })),
    );
  },
);
