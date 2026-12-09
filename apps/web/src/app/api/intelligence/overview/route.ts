import { getNewsOverview } from "@dexera/api-client";
import { spanQuery } from "@/lib/server/intelligence";
import { intelligenceRoute } from "@/lib/server/intelligence-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Stories per tracked market and category over a span of at most a day, an hour a bucket. */
export const GET = intelligenceRoute(
  "news",
  (request) => spanQuery(new URL(request.url)),
  getNewsOverview,
);
