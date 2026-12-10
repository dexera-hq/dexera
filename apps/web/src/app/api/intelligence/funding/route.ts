import { getFunding } from "@dexera/api-client";
import { intelligenceRoute, NO_QUERY } from "@/lib/server/intelligence-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every tracked market's funding read so far. */
export const GET = intelligenceRoute("context", NO_QUERY, (transport, token, _query, options) =>
  getFunding(transport, token, options),
);
