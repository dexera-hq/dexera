import { getInstruments, type InstrumentList } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The instrument catalog and its data source, for the signed-in person. */
export const GET = apiRoute(
  { event: "market_instruments_unavailable", domain: "market" },
  (request) =>
    withSession(async (token) =>
      resultResponse<InstrumentList>(
        await getInstruments(await apiTransport(), token, { signal: request.signal }),
      ),
    ),
);
