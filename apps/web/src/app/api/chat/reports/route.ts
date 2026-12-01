import { fileReport, isReportRequest } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Reports a message, a person or a room. */
export const POST = apiRoute(
  { event: "chat_report_unavailable", domain: "chat", sameOrigin: true },
  async (request) => {
    return withJson(request, isReportRequest, (body) =>
      withSession(async (token) =>
        emptyResponse(
          await fileReport(await apiTransport(), token, body, { signal: request.signal }),
        ),
      ),
    );
  },
);
