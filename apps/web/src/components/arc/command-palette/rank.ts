// Dexera: orders the palette's results (see UI-SOURCES.md).

/**
 * `items` by `rank`, lowest first, with each group's items together and groups ordered by their
 * best item, so the list's order is the order it is drawn in. Ties keep their order.
 */
export function rankItems<Item extends { group?: string }>(
  items: readonly Item[],
  rank: (item: Item) => number,
): Item[] {
  const ranked = items
    .map((item) => ({ item, rank: rank(item) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
  const groups = new Map<string | undefined, Item[]>();
  for (const item of ranked) {
    const group = groups.get(item.group);
    if (group) group.push(item);
    else groups.set(item.group, [item]);
  }
  return [...groups.values()].flat();
}
