import { API_LIMITS } from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import type { Trade } from "./model";
export const journalPath = (trade: Trade) =>
  WEB_API.journalEntry(trade.walletId, trade.tradeNumber);
export function journalProblem(notes: string, tags: readonly string[]): string | null {
  if (!notes.trim() && !tags.length) return "Add notes or at least one tag.";
  if ([...notes].length > API_LIMITS.journal_notes_chars)
    return `Keep notes to ${API_LIMITS.journal_notes_chars} characters.`;
  if (/[\p{Cc}]/u.test(notes.replace(/[\n\r\t]/g, "")))
    return "Remove control characters from your notes.";
  if (tags.length > API_LIMITS.journal_tags) return `Keep up to ${API_LIMITS.journal_tags} tags.`;
  if (
    tags.some(
      (tag) =>
        !tag.trim() ||
        tag.trim() !== tag ||
        [...tag].length > API_LIMITS.journal_tag_chars ||
        /\p{Cc}/u.test(tag),
    )
  )
    return `Use single-line tags of up to ${API_LIMITS.journal_tag_chars} characters.`;
  if (new Set(tags.map((tag) => tag.toLowerCase())).size !== tags.length)
    return "Use each tag only once.";
  return null;
}
