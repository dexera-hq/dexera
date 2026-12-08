"use client";

import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";

/** Rows drawn beyond each edge of the view, so a quick scroll or Tab finds cards in place. */
const OVERSCAN = 2;
/** Rows the grid reserves, and draws first, before it has measured itself. */
const FIRST_ROWS = 4;

type Layout = { columns: number; width: number; gap: number; row: number };

/**
 * A grid of equal cards that draws only the rows near the view. Columns follow the same rule as
 * `repeat(auto-fill, minmax(min, 1fr))`; the row height is the tallest card drawn. The
 * list keeps its full height, so the scrollbar stays honest.
 */
export function VirtualGrid<Item>({
  items,
  keyOf,
  render,
  min,
  estimate,
  className,
}: {
  items: readonly Item[];
  keyOf: (item: Item) => string;
  render: (item: Item) => ReactNode;
  /** Narrowest a card may be, in pixels. */
  min: number;
  /** A card's height before one is measured. */
  estimate: number;
  className?: string;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [rows, setRows] = useState({ first: 0, last: FIRST_ROWS });

  const columns = layout?.columns ?? 1;
  const rowHeight = layout?.row ?? estimate;
  const gap = layout?.gap ?? 0;
  const count = Math.ceil(items.length / columns);

  // Rows near the viewport, whichever element scrolls the page.
  const visible = useCallback(() => {
    const node = list.current;
    if (!node) return;
    const top = node.getBoundingClientRect().top;
    const pitch = rowHeight + gap;
    const last = Math.max(0, count - 1);
    const first = Math.min(last, Math.max(0, Math.floor(-top / pitch) - OVERSCAN));
    const end = Math.min(
      last,
      Math.max(first, Math.ceil((window.innerHeight - top) / pitch) + OVERSCAN),
    );
    setRows((current) =>
      current.first === first && current.last === end ? current : { first, last: end },
    );
  }, [rowHeight, gap, count]);

  // Columns and gap from the list's width, again whenever it changes.
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const measure = () => {
      const style = getComputedStyle(node);
      const space = Number.parseFloat(style.columnGap) || 0;
      const width = node.clientWidth;
      const fit = Math.max(1, Math.floor((width + space) / (Math.min(min, width) + space)));
      setLayout((current) => {
        const card = (width - space * (fit - 1)) / fit;
        // A new column count measures the row again.
        const row = current && current.columns === fit ? current.row : estimate;
        return current && current.columns === fit && current.width === card && current.gap === space
          ? current
          : { columns: fit, width: card, gap: space, row };
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [min, estimate]);

  // The tallest card drawn sets the row height; each keeps its own.
  useLayoutEffect(() => {
    const node = list.current;
    if (!node || !layout) return;
    let tallest = 0;
    for (const item of node.querySelectorAll<HTMLElement>(":scope > li"))
      tallest = Math.max(tallest, item.offsetHeight);
    if (tallest > 0 && Math.abs(tallest - layout.row) > 0.5)
      setLayout((current) => (current ? { ...current, row: tallest } : current));
  });

  useLayoutEffect(() => {
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(visible);
    };
    visible();
    // Capture hears every scrolling element, so the grid need not know which one moves it.
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
    };
  }, [visible]);

  const shown: ReactNode[] = [];
  // Nothing is drawn until the grid knows its columns, which it learns before the first paint.
  const drawn = layout ? Math.min(rows.last, count - 1) : -1;
  for (let row = rows.first; row <= drawn; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const item = items[index];
      if (item === undefined) break;
      shown.push(
        <li
          key={keyOf(item)}
          aria-setsize={items.length}
          aria-posinset={index + 1}
          style={{
            position: "absolute",
            top: row * (rowHeight + gap),
            left: layout ? column * (layout.width + gap) : 0,
            width: layout ? layout.width : "100%",
          }}
        >
          {render(item)}
        </li>,
      );
    }
  }

  return (
    <ul
      ref={list}
      className={className}
      style={{
        position: "relative",
        // Until then a few rows' worth, so nothing around it sizes itself to one long column.
        height: !layout
          ? Math.min(count, FIRST_ROWS) * estimate
          : count > 0
            ? count * rowHeight + (count - 1) * gap
            : 0,
      }}
    >
      {shown}
    </ul>
  );
}
