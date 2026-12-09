import { API_ERRORS, getNewsArticle, isArticleId } from "@dexera/api-client";
import { intelligenceRoute } from "@/lib/server/intelligence-route";
import { failureResponse } from "@/lib/server/responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One story with Dexera's reading of it. */
export const GET = intelligenceRoute(
  "news",
  async (_request, { params }: { params: Promise<{ article: string }> }) => {
    const { article } = await params;
    return isArticleId(article) ? article : failureResponse(API_ERRORS.unknown_article);
  },
  getNewsArticle,
);
