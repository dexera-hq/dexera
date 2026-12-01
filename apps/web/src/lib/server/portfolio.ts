import {
  API_ENUMS,
  API_LIMITS,
  isOneOf,
  isWalletId,
  type PortfolioQuery,
} from "@dexera/api-client";
import { onlyParams } from "./request";

/** Shape checks only; Rust owns every period, filter and financial calculation. */
export function portfolioQuery(url: URL): PortfolioQuery | undefined {
  if (!onlyParams(url, ["period", "search", "side", "outcome", "wallet"])) return undefined;
  if ([...url.searchParams.keys()].some((key) => url.searchParams.getAll(key).length !== 1))
    return undefined;
  const period = url.searchParams.get("period") ?? "30d";
  const search = url.searchParams.get("search") ?? "";
  const side = url.searchParams.get("side");
  const wallet = url.searchParams.get("wallet");
  const outcome = url.searchParams.get("outcome") ?? "all";
  if (
    !isOneOf(API_ENUMS.PortfolioPeriod, period) ||
    !isOneOf(API_ENUMS.PortfolioOutcome, outcome) ||
    (side !== null && !isOneOf(API_ENUMS.PortfolioSide, side)) ||
    (wallet !== null && !isWalletId(wallet)) ||
    [...search].length > API_LIMITS.portfolio_search_chars ||
    /\p{Cc}/u.test(search)
  )
    return undefined;
  return { period, search, side: side ?? undefined, outcome, wallet: wallet ?? undefined };
}
