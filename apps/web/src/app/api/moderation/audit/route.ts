import { getPlatformAudit } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, beforeParam } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What staff did, newest first. */
export const GET = apiRoute(
  { event: "moderation_audit_unavailable", domain: "chat" },
  async (request) => {
    const before = beforeParam(new URL(request.url));
    if (before === null) return invalidRequest();
    return withSession(async (token) =>
      resultResponse(
        await getPlatformAudit(await apiTransport(), token, { before }, { signal: request.signal }),
      ),
    );
  },
);
