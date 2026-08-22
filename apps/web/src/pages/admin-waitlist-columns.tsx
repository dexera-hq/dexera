import { waitlistStatusLabel } from "./admin-action-labels";
import type { WaitlistRow } from "./admin-types";

export function AdminWaitlistStatus({ row }: { row: WaitlistRow }) {
  const tone =
    row.status === "waiting"
      ? "bg-[var(--waitlist-waiting)]"
      : row.status === "invited"
        ? "bg-[var(--waitlist-invited)]"
        : row.status === "rejected" || row.user?.accessStatus === "revoked"
          ? "bg-[var(--waitlist-rejected)]"
          : "bg-[var(--waitlist-granted)]";

  return (
    <span className="inline-flex items-center gap-2 text-sm text-[var(--waitlist-status-text)]">
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${tone}`} />
      {waitlistStatusLabel(row)}
    </span>
  );
}
