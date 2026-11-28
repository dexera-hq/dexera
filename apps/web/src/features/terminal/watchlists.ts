import { API_LIMITS, type Watchlist } from "@dexera/api-client";
import { cleanText, overLimit } from "@/lib/text";

export const FAVORITES = API_LIMITS.watchlist_favorites_id;

/** Shared by create and inline rename; the server remains authoritative. */
export function watchlistNameProblem(
  value: string,
  lists: readonly Watchlist[],
  except?: string,
): string | null {
  const name = cleanText(value);
  if (!name) return "Enter a list name.";
  const long = overLimit(name, API_LIMITS.watchlist_name_chars);
  if (long) return long;
  if (/\p{Cc}/u.test(name)) return "Use a single line without control characters.";
  if (lists.some((list) => list.id !== except && list.name.toLowerCase() === name.toLowerCase()))
    return "Choose a name you haven't used yet.";
  return null;
}
