import type { NewsArticle, NewsCursor, NewsPage } from "@dexera/api-client";

/** The stories shown and the cursor of the page after them. */
export type NewsList = { articles: NewsArticle[]; next: NewsCursor | null };

/** Newest first, as the API lists them: published time, then id. */
function newestFirst(a: NewsArticle, b: NewsArticle) {
  return b.published_at_ms - a.published_at_ms || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/**
 * `shown` with `first`, the newest page read again, folded in: new stories take their place and
 * the older pages already loaded stay. When so much arrived that `first` does not reach the
 * stories shown, it replaces them, since what lies between is unknown.
 */
export function withNewest(shown: NewsList, first: NewsPage): NewsList {
  const ids = new Set(shown.articles.map((article) => article.id));
  const reaches = !first.next || first.articles.some((article) => ids.has(article.id));
  if (!reaches || shown.articles.length === 0) {
    return { articles: first.articles, next: first.next ?? null };
  }
  const fresh = first.articles.filter((article) => !ids.has(article.id));
  if (fresh.length === 0) return shown;
  return { articles: [...fresh, ...shown.articles].sort(newestFirst), next: shown.next };
}
