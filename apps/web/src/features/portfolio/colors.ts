/** Presentation only: zero and unavailable amounts have no gain/loss meaning. */
export function pnlTone(value: number | null | undefined) {
  return value == null || value === 0 ? "neutral" : value > 0 ? "positive" : "negative";
}

export function pnlColor(value: number) {
  return value > 0
    ? "var(--portfolio-gain)"
    : value < 0
      ? "var(--portfolio-loss)"
      : "var(--foreground)";
}
