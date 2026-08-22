import { Toaster } from "@/components/ui/sonner";
import { m } from "@/lib/i18n";

import { AdminInvite, AdminSummary, AdminToolbar } from "./admin-controls";
import { AdminWaitlistTable } from "./admin-waitlist-table";
import { useAdminInvite } from "./use-admin-invite";
import { useAdminWaitlist } from "./use-admin-waitlist";

export function AdminPage() {
  const waitlist = useAdminWaitlist();
  const invitation = useAdminInvite(waitlist.reload);

  return (
    <div className="flex min-h-full flex-col gap-4 overflow-visible bg-background px-4 py-6 text-foreground sm:px-6 lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-8">
      <h1 className="sr-only">{m.admin_title()}</h1>
      <AdminSummary
        counts={waitlist.counts}
        status={waitlist.status}
        setStatus={waitlist.changeStatus}
      />
      <AdminInvite
        email={invitation.email}
        error={invitation.error}
        state={invitation.state}
        setEmail={invitation.setEmail}
        sendInvite={invitation.sendInvite}
      />
      <AdminToolbar
        status={waitlist.status}
        setStatus={waitlist.changeStatus}
        search={waitlist.search}
        setSearch={waitlist.changeSearch}
        selectedRows={waitlist.selectedRows}
        bulkAction={waitlist.bulkAction}
        busyIds={waitlist.busyIds}
      />
      <AdminWaitlistTable
        rows={waitlist.rows}
        loading={waitlist.loading}
        busyIds={waitlist.busyIds}
        nextCursor={waitlist.nextCursor}
        loadMore={waitlist.loadMore}
        action={waitlist.action}
        selectedIds={waitlist.selectedIds}
        setSelectedIds={waitlist.setSelectedIds}
      />
      <Toaster position="bottom-right" visibleToasts={4} />
    </div>
  );
}
