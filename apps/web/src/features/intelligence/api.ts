import {
  isNewsOverview,
  isNewsPage,
  isNewsSources,
  type NewsOverviewQuery,
  type NewsQuery,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webJson, withQuery } from "@/lib/web-client";

export const fetchNews = (query: NewsQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.newsArticles, query), isNewsPage, { signal });

export const fetchOverview = (query: NewsOverviewQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.newsOverview, query), isNewsOverview, { signal });

export const fetchSources = (signal: AbortSignal) =>
  webJson(WEB_API.newsSources, isNewsSources, { signal });
