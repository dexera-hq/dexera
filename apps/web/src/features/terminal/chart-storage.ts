// The browser storage entry for the chart, in a module of its own (no React, no aliases) so the
// end-to-end tests read the same key the terminal writes.

/** One browser entry for the chart: its settings, and the drawings on each market. */
export const CHART_STORAGE_KEY = "dexera.chart.v1";
