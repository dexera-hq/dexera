/** How the day's markets and topics are ordered: those with stories first, busiest first. */

/** Items with stories, busiest first, and the quiet ones in their given order. */
export function byStories<Item>(items: readonly Item[], articlesOf: (item: Item) => number) {
  return {
    busy: items
      .filter((item) => articlesOf(item) > 0)
      .sort((a, b) => articlesOf(b) - articlesOf(a)),
    quiet: items.filter((item) => articlesOf(item) === 0),
  };
}

/** Items whose label holds `query`, ignoring case and spaces around it: those starting with it
 *  first, each group in its given order. An empty query keeps every item. */
export function matching<Item>(
  items: readonly Item[],
  labelOf: (item: Item) => string,
  query: string,
) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  const label = (item: Item) => labelOf(item).toLowerCase();
  return [
    ...items.filter((item) => label(item).startsWith(needle)),
    ...items.filter((item) => !label(item).startsWith(needle) && label(item).includes(needle)),
  ];
}
