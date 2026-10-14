import {
  isPortfolioEvent,
  isPortfolioSnapshot,
  type PortfolioQuery,
  readEventStream,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webJson, webStream, withQuery } from "@/lib/web-client";

export const fetchPortfolio = (query: PortfolioQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.portfolio, query), isPortfolioSnapshot, { signal });

/** Heartbeats also reset the idle bound; a silent connection is retried. */
export async function* portfolioEvents(query: PortfolioQuery, signal: AbortSignal) {
  const idle = new AbortController();
  let timeout = setTimeout(() => idle.abort(), 20_000);
  try {
    const body = await webStream(withQuery(WEB_API.portfolioStream, query), {
      signal: AbortSignal.any([signal, idle.signal]),
    });
    for await (const event of readEventStream(body, isPortfolioEvent)) {
      clearTimeout(timeout);
      timeout = setTimeout(() => idle.abort(), 30_000);
      yield event;
    }
  } finally {
    clearTimeout(timeout);
  }
}
