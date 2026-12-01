import { getJournal } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, onlyParams } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const GET = apiRoute({ event: "journal_unavailable", domain: "journal" }, (request) =>
  withSession(async (token) =>
    onlyParams(new URL(request.url), [])
      ? resultResponse(await getJournal(await apiTransport(), token, { signal: request.signal }))
      : invalidRequest(),
  ),
);
