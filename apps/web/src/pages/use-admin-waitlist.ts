import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useToast } from "@/components/toast-provider";
import { isCommittedEmailError } from "@/lib/api";
import { useApplicationApi } from "@/lib/application-api-service";
import { humanizeError } from "@/lib/errors";
import { m } from "@/lib/i18n";
import { resetAdminWaitlist } from "@/lib/query-client";

import { executeAdminBulkAction } from "./admin-bulk-actions";
import { executeAdminRequest, updateBusyIds } from "./admin-requests";
import {
  type AdminAction,
  type AdminActionRequest,
  type AdminBulkAction,
  getAdminActionRequest,
  type StatusFilter,
} from "./admin-types";
import { adminWaitlistQueryOptions, type AdminWaitlistFilters } from "./admin-waitlist-query";

export function useAdminWaitlist() {
  const api = useApplicationApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<AdminWaitlistFilters>({ status: "all", search: "" });
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const waitlist = useInfiniteQuery(adminWaitlistQueryOptions(filters, api));
  const requestMutation = useMutation({
    mutationFn: (request: AdminActionRequest) => executeAdminRequest(request, api),
  });
  const rows = useMemo(
    () => waitlist.data?.pages.flatMap((page) => page.items) ?? [],
    [waitlist.data?.pages],
  );
  const counts = waitlist.data?.pages[0]?.counts ?? {};
  const nextCursor = waitlist.isPlaceholderData
    ? null
    : (waitlist.data?.pages.at(-1)?.nextCursor ?? null);

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.includes(row.id)),
    [rows, selectedIds],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setFilters({ status, search }), 220);
    return () => window.clearTimeout(timer);
  }, [search, status]);

  useEffect(() => {
    if (
      waitlist.error &&
      !(waitlist.error instanceof Error && waitlist.error.name === "AbortError")
    ) {
      toast.error(m.admin_load_failed(), { description: humanizeError(waitlist.error) });
    }
  }, [toast, waitlist.error, waitlist.errorUpdatedAt]);

  const action = useCallback<AdminAction>(
    async (row, kind) => {
      const request = getAdminActionRequest(row, kind);
      if (!request) return;
      updateBusyIds(setBusyIds, [row.id], true);
      try {
        await requestMutation.mutateAsync(request);
        setSelectedIds((current) => current.filter((id) => id !== row.id));
        toast.success(m.admin_action_completed());
      } catch (error) {
        if (isCommittedEmailError(error)) toast.warning(m.admin_email_delayed());
        else toast.error(m.admin_action_failed(), { description: humanizeError(error) });
      } finally {
        await resetAdminWaitlist(queryClient);
        updateBusyIds(setBusyIds, [row.id], false);
      }
    },
    [queryClient, requestMutation, toast],
  );

  const bulkAction = useCallback<AdminBulkAction>(
    async (selected, kind) => {
      const eligibleIds = selected
        .filter((row) => getAdminActionRequest(row, kind))
        .map((row) => row.id);
      if (!eligibleIds.length) return;

      updateBusyIds(setBusyIds, eligibleIds, true);
      const result = await executeAdminBulkAction(selected, kind, (request) =>
        requestMutation.mutateAsync(request),
      );
      setSelectedIds([]);
      await resetAdminWaitlist(queryClient);
      updateBusyIds(setBusyIds, result.targetIds, false);

      const message = m.admin_bulk_result(result);
      if (result.failed === 0 && result.warning === 0) toast.success(message);
      else if (result.failed === 0) toast.warning(message);
      else if (result.success === 0 && result.warning === 0) toast.error(message);
      else toast.warning(message);
    },
    [queryClient, requestMutation, toast],
  );

  const loadMore = useCallback(
    async (_cursor: string) => {
      if (waitlist.isFetchingNextPage || waitlist.isPlaceholderData) return;
      await waitlist.fetchNextPage();
    },
    [waitlist],
  );
  const reload = useCallback(async () => {
    await resetAdminWaitlist(queryClient);
  }, [queryClient]);

  function changeStatus(nextStatus: StatusFilter) {
    setSelectedIds([]);
    setStatus(nextStatus);
  }

  function changeSearch(nextSearch: string) {
    setSelectedIds([]);
    setSearch(nextSearch);
  }

  return {
    rows,
    counts,
    nextCursor,
    loading: waitlist.isFetching,
    status,
    search,
    busyIds,
    selectedIds,
    selectedRows,
    setSelectedIds,
    action,
    bulkAction,
    loadMore,
    reload,
    changeStatus,
    changeSearch,
  };
}
