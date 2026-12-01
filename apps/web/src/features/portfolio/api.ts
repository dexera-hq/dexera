import { isPortfolioSnapshot, type PortfolioQuery } from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webJson, withQuery } from "@/lib/web-client";

export const fetchPortfolio = (query: PortfolioQuery, signal: AbortSignal) =>
  webJson(withQuery(WEB_API.portfolio, query), isPortfolioSnapshot, { signal });
