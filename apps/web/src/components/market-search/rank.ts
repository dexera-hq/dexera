import type { CommandItem } from "@/components/arc/command-palette/command-palette";

/** What marks a market no longer listed, in place of its kind. */
export const DELISTED_TAG = "delisted";

/**
 * How well a market matches a search in lower case, best first: its symbol or id exactly, then a
 * symbol, id or name that starts with it, then one that has a word starting with it, then the
 * rest. A one letter symbol such as `S` is part of almost every market's text, so without this
 * its own market would be buried. Delisted markets stay after every listed one.
 */
export function rankMarket(item: CommandItem, query: string): number {
  // The keywords `searchItem` gives: the symbol, quote, market name and tag.
  const [symbol = "", , name = "", tag] = item.keywords ?? [];
  const text = [symbol, item.label, name, item.description ?? ""].map((part) => part.toLowerCase());
  const last = 4;
  let rank = last - 1;
  if (text.includes(query)) rank = 0;
  else if (text.some((part) => part.startsWith(query))) rank = 1;
  else if (text.some((part) => part.split(/\W+/).some((word) => word.startsWith(query)))) rank = 2;
  return tag === DELISTED_TAG ? rank + last : rank;
}
