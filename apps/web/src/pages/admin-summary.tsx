import { Button } from "@/components/beui/button";
import { m } from "@/lib/i18n";

import { statusFilterLabel } from "./admin-action-labels";
import type { Status, StatusFilter } from "./admin-types";

const summaryStatuses: Array<{ status: StatusFilter; dot: string }> = [
  { status: "all", dot: "bg-[var(--waitlist-total)]" },
  { status: "waiting", dot: "bg-[var(--waitlist-waiting)]" },
  { status: "invited", dot: "bg-[var(--waitlist-invited)]" },
  { status: "accepted", dot: "bg-[var(--waitlist-granted)]" },
];

export function AdminSummary({
  counts,
  status,
  setStatus,
}: {
  counts: Partial<Record<Status, number>>;
  status: StatusFilter;
  setStatus: (status: StatusFilter) => void;
}) {
  const total = Object.values(counts).reduce((sum, count) => sum + (count ?? 0), 0);

  return (
    <section
      aria-label={m.admin_summary()}
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      {summaryStatuses.map((item) => {
        const selectedStatus = item.status;
        const count = selectedStatus === "all" ? total : (counts[selectedStatus] ?? 0);
        const label =
          selectedStatus === "all" ? m.admin_total() : statusFilterLabel(selectedStatus);

        return (
          <Button
            key={item.status}
            type="button"
            variant="outline"
            aria-label={`${count} ${label}`}
            aria-pressed={status === item.status}
            onClick={() => setStatus(item.status)}
            className="h-[104px] flex-col items-start justify-center gap-3 rounded-lg border-[var(--waitlist-border)] bg-[#fbfbfc] px-5 py-4 text-left shadow-none hover:bg-[var(--waitlist-muted)] aria-pressed:border-primary/30 aria-pressed:bg-primary/[0.035]"
          >
            <span className="inline-flex items-center gap-2 text-sm font-normal text-[var(--waitlist-label)]">
              <span aria-hidden="true" className={`size-2 rounded-full ${item.dot}`} />
              {label}
            </span>
            <strong className="text-[1.65rem] font-semibold leading-none tracking-tight text-[var(--waitlist-strong)]">
              {count.toLocaleString()}
            </strong>
          </Button>
        );
      })}
    </section>
  );
}
