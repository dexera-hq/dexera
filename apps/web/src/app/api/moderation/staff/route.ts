import { getStaff } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Everyone with a platform role. */
export const GET = apiRoute(
  { event: "moderation_staff_unavailable", domain: "chat" },
  async (request) => {
    return withSession(async (token) =>
      resultResponse(await getStaff(await apiTransport(), token, { signal: request.signal })),
    );
  },
);
