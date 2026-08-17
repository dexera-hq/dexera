import { useState } from "react";

import { Table } from "@/components/motion/table";
import { m } from "@/lib/i18n";

import type { AdminAction, WaitlistRow } from "./admin-types";
import { useAdminWaitlistColumns } from "./admin-waitlist-columns";

export function AdminWaitlistTable({
  rows,
  loading,
  busyId,
  nextCursor,
  loadMore,
  action,
}: {
  rows: WaitlistRow[];
  loading: boolean;
  busyId: string | null;
  nextCursor: string | null;
  loadMore: (cursor: string) => Promise<void>;
  action: AdminAction;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const columns = useAdminWaitlistColumns({ action, busyId });

  return (
    <section className="mt-4 overflow-hidden bg-white">
      {selectedIds.length ? (
        <p className="border-x border-t border-[#d8d8d2] px-4 py-3 font-mono text-[10px] tracking-[0.08em] text-[#6d6d67]">
          {m.common_selected({ count: selectedIds.length }).toUpperCase()}
        </p>
      ) : null}
      <Table
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        selectable
        selectedRowIds={selectedIds}
        onSelectionChange={setSelectedIds}
        height={Math.min(620, Math.max(360, window.innerHeight - 365))}
        rowHeight={72}
        loading={loading}
        emptyState={m.admin_no_entries()}
        {...(nextCursor ? { onEndReached: () => void loadMore(nextCursor) } : {})}
        className="rounded-none border-[#d8d8d2]"
      />
    </section>
  );
}
