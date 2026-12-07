/** How the day's markets and topics are ordered: those with stories first, busiest first. */

/** Items with stories, busiest first, and the quiet ones in their given order. */
export function byStories<Item extends { articles: number }>(items: readonly Item[]) {
  return {
    busy: items.filter((item) => item.articles > 0).sort((a, b) => b.articles - a.articles),
    quiet: items.filter((item) => item.articles === 0),
  };
}
