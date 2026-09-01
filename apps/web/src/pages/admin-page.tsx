import { m } from "@/lib/i18n";

import { AdminBulkActionsMenu } from "./admin-bulk-actions-menu";
import { AdminSummary, AdminToolbar } from "./admin-controls";
import { AdminPagination } from "./admin-pagination";
import { AdminStatusTabs } from "./admin-status-tabs";
import { AdminWaitlistTable } from "./admin-waitlist-table";
import { useAdminInvite } from "./use-admin-invite";
import { useAdminWaitlist } from "./use-admin-waitlist";

export function AdminPage() {
  const waitlist = useAdminWaitlist();
  const invitation = useAdminInvite();

  return (
    <div className="flex min-h-full flex-col gap-5 overflow-visible bg-[#f7f8fa] px-4 py-5 text-foreground sm:px-6 lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-8 lg:py-6">
      <h1 className="text-2xl font-semibold tracking-tight text-[var(--waitlist-strong)]">
        {m.admin_title()}
      </h1>
      <section className="flex min-h-[720px] flex-1 flex-col overflow-hidden rounded-xl border border-[var(--waitlist-border)] bg-background shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:min-h-0">
        <AdminToolbar
          search={waitlist.search}
          setSearch={waitlist.changeSearch}
          exporting={waitlist.exporting}
          exportCsv={waitlist.exportCsv}
          invitation={invitation}
        />
        <div className="px-5 py-4 lg:px-6">
          <AdminSummary
            counts={waitlist.counts}
            status={waitlist.status}
            setStatus={waitlist.changeStatus}
          />
        </div>
        <div className="overflow-x-auto border-b border-[var(--waitlist-border)] px-5 lg:px-6">
          <AdminStatusTabs status={waitlist.status} setStatus={waitlist.changeStatus} />
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <AdminWaitlistTable
            rows={waitlist.rows}
            loading={waitlist.loading}
            busyIds={waitlist.busyIds}
            action={waitlist.action}
            selectedIds={waitlist.selectedIds}
            setSelectedIds={waitlist.setSelectedIds}
            sort={waitlist.sort}
            setSort={waitlist.changeSort}
          />
          <AdminBulkActionsMenu
            selectedRows={waitlist.selectedRows}
            bulkAction={waitlist.bulkAction}
            busyIds={waitlist.busyIds}
            clearSelection={waitlist.clearSelection}
          />
          <AdminPagination
            page={waitlist.page}
            pageSize={waitlist.pageSize}
            pageCount={waitlist.pageCount}
            total={waitlist.total}
            loading={waitlist.loading}
            setPage={waitlist.changePage}
          />
        </div>
      </section>
    </div>
  );
}
