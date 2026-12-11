import { getCalendar } from "@dexera/api-client";
import { calendarQuery } from "@/lib/server/intelligence";
import { intelligenceRoute } from "@/lib/server/intelligence-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Scheduled events and macroeconomic releases over a span of at most a quarter. */
export const GET = intelligenceRoute(
  "context",
  (request) => calendarQuery(new URL(request.url)),
  getCalendar,
);
