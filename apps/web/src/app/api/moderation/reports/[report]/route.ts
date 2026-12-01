import { actOnReport, getReport, isReportActionRequest } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { reportParam, unknownReport } from "@/lib/server/chat";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ report: string }> };

/** One report. Opening it is recorded. */
export const GET = apiRoute<Context>(
  { event: "moderation_report_unavailable", domain: "chat" },
  async (request, context) => {
    const report = await reportParam(context);
    if (!report) return unknownReport();
    return withSession(async (token) =>
      resultResponse(
        await getReport(await apiTransport(), token, report, { signal: request.signal }),
      ),
    );
  },
);

/** Closes or reopens it, or deletes the message it is about. */
export const POST = apiRoute<Context>(
  { event: "moderation_report_act_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const report = await reportParam(context);
    if (!report) return unknownReport();
    return withJson(request, isReportActionRequest, (body) =>
      withSession(async (token) =>
        resultResponse(
          await actOnReport(await apiTransport(), token, report, body, { signal: request.signal }),
        ),
      ),
    );
  },
);
