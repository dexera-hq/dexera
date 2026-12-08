import { API_ERRORS, getNewsArticle, isArticleId } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute } from "@/lib/server/request";
import { failureResponse, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One story with Dexera's reading of it. */
export const GET = apiRoute<{ params: Promise<{ article: string }> }>(
  { event: "news_unavailable", domain: "news" },
  async (request, { params }) => {
    const { article } = await params;
    if (!isArticleId(article)) return failureResponse(API_ERRORS.unknown_article);
    return withSession(async (token) =>
      resultResponse(
        await getNewsArticle(await apiTransport(), token, article, { signal: request.signal }),
      ),
    );
  },
);
