import { getNewsArticles } from "@dexera/api-client";
import { newsQuery } from "@/lib/server/intelligence";
import { intelligenceRoute } from "@/lib/server/intelligence-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Stored stories, newest first. */
export const GET = intelligenceRoute(
  "news",
  (request) => newsQuery(new URL(request.url)),
  getNewsArticles,
);
