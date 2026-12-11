/** Reading a CSS grid's tracks as laid out, for cards and lists that fit themselves to it. */

/** How many columns the grid with this computed style lays out. */
export const columnCount = (style: CSSStyleDeclaration) =>
  style.gridTemplateColumns.split(" ").filter(Boolean).length || 1;

export type GridMeasures = {
  columns: number;
  /** One column's width and one implicit row's height, in pixels. */
  column: number;
  row: number;
  columnGap: number;
  rowGap: number;
};

/** The measures of `grid` as laid out now. */
export function gridMeasures(grid: Element): GridMeasures {
  const style = getComputedStyle(grid);
  return {
    columns: columnCount(style),
    column: Number.parseFloat(style.gridTemplateColumns) || 0,
    row: Number.parseFloat(style.gridAutoRows) || 0,
    columnGap: Number.parseFloat(style.columnGap) || 0,
    rowGap: Number.parseFloat(style.rowGap) || 0,
  };
}

/** The length of `cells` cells and the gaps between them. */
export const across = (cells: number, cell: number, gap: number) =>
  cells * cell + (cells - 1) * gap;

/** How many whole cells, from one to `most`, a length comes closest to. */
export const cellsIn = (length: number, cell: number, gap: number, most: number) =>
  Math.min(most, Math.max(1, Math.round((length + gap) / (cell + gap))));
