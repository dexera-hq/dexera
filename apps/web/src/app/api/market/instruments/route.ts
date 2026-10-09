import { getInstruments, type InstrumentList } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import {
  failureResponse,
  json,
  UNAVAILABLE,
  unauthenticated,
  unavailableResponse,
} from "@/lib/server/responses";
import { sessionToken } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The instrument catalog and its data source, for the signed-in person. */
export async function GET() {
  const token = await sessionToken();
  if (!token) return unauthenticated();
  try {
    const result = await getInstruments(await apiTransport(), token);
    return result.ok ? json<InstrumentList>(result.data) : failureResponse(result);
  } catch {
    return unavailableResponse("market_instruments_unavailable", UNAVAILABLE.market);
  }
}
