import { cn } from "@/lib/utils";

const statusCopy = {
  fixture: { symbol: "◇", label: "Fixture data", tone: "neutral" },
  fresh: { symbol: "↑", label: "Fresh", tone: "positive" },
  delayed: { symbol: "!", label: "Delayed", tone: "warning" },
  stale: { symbol: "↓", label: "Stale", tone: "warning" },
  unavailable: { symbol: "×", label: "Unavailable", tone: "negative" },
  market_closed: { symbol: "–", label: "Market closed", tone: "neutral" },
} as const;

export function StatusBadge({ status }: { status: keyof typeof statusCopy }) {
  const copy = statusCopy[status];
  return (
    <span className={cn("status-badge", `status-${copy.tone}`)} data-status={status}>
      <span aria-hidden="true" className="status-dot" />
      <span aria-hidden="true">{copy.symbol}</span>
      {copy.label}
    </span>
  );
}
