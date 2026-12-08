import { getPositioning } from "@dexera/api-client";
import { positioningQuery } from "@/lib/server/intelligence";
import { intelligenceRoute } from "@/lib/server/intelligence-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Every followed futures market's latest week of positioning, now or as of a past moment. */
export const GET = intelligenceRoute(
  "context",
  (request) => positioningQuery(new URL(request.url)),
  getPositioning,
);
