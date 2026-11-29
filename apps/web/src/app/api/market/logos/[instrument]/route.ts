import { API_ERRORS, getMarketLogo, isInstrumentId } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { failureResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** That a market has no logo is worth keeping for a while too. */
const MISSING_CACHE_CONTROL = "private, max-age=86400";

function missing() {
  const response = failureResponse(API_ERRORS.unknown_logo);
  response.headers.set("Cache-Control", MISSING_CACHE_CONTROL);
  return response;
}

/**
 * A market's logo for signed-in people, as the API rebuilt it: SVG, with the API's caching,
 * `nosniff` and sandboxing headers.
 */
export const GET = apiRoute<{ params: Promise<{ instrument: string }> }>(
  { event: "market_logo_unavailable", domain: "market" },
  async (request, { params }) => {
    const { instrument } = await params;
    if (!isInstrumentId(instrument)) return missing();
    return withSession(async (token) => {
      const result = await getMarketLogo(await apiTransport(), token, instrument, {
        signal: request.signal,
      });
      if (!result.ok) return result.status === 404 ? missing() : failureResponse(result);
      const headers = new Headers(result.data.headers);
      headers.set("Content-Type", "image/svg+xml");
      return new Response(result.data.svg, { status: 200, headers });
    });
  },
);
