import type { AdminWaitlistExportInput } from "@dexera/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  type SortState,
  type StatusFilter,
  type WaitlistRow,
} from "./admin-types";
import { adminWaitlistQueryOptions } from "./admin-waitlist-query";

const DEFAULT_SORT: SortState = { key: "createdAt", direction: "desc" };
const EMPTY_ROWS: WaitlistRow[] = [];

export function useAdminWaitlist() {
  const api = useApplicationApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [requestedPage, setPageState] = useState(1);
  const [sort, setSortState] = useState<SortState>(DEFAULT_SORT);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const waitlist = useQuery(
    adminWaitlistQueryOptions({ status, search: debouncedSearch, page: requestedPage, sort }, api),
  );
  const requestMutation = useMutation({
    mutationFn: (request: AdminActionRequest) => executeAdminRequest(request, api),
  });
  const rows = waitlist.data?.items ?? EMPTY_ROWS;
  const counts = waitlist.data?.counts ?? {};
  const total = waitlist.data?.total ?? 0;
  const pageCount = waitlist.data?.pageCount ?? 0;
  const page = waitlist.data?.page ?? requestedPage;

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.includes(row.id)),
    [rows, selectedIds],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [search]);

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

  const reload = useCallback(async () => {
    await resetAdminWaitlist(queryClient);
  }, [queryClient]);

  const exportCsv = useCallback(async () => {
    setExporting(true);
    try {
      const input: AdminWaitlistExportInput = {
        sortBy: sort.key,
        sortDirection: sort.direction,
      };
      if (status !== "all") input.status = status;
      if (debouncedSearch) input.search = debouncedSearch;
      const blob = await api.exportAdminWaitlist(input);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "dexera-waitlist.csv";
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success(m.admin_export_ready());
    } catch (error) {
      toast.error(m.admin_export_failed(), { description: humanizeError(error) });
    } finally {
      setExporting(false);
    }
  }, [api, debouncedSearch, sort.direction, sort.key, status, toast]);

  function clearSelection() {
    setSelectedIds([]);
  }

  function changeStatus(nextStatus: StatusFilter) {
    clearSelection();
    setPageState(1);
    setStatus(nextStatus);
  }

  function changeSearch(nextSearch: string) {
    clearSelection();
    setPageState(1);
    setSearch(nextSearch);
  }

  function changeSort(nextSort: SortState) {
    clearSelection();
    setPageState(1);
    setSortState(nextSort);
  }

  function changePage(nextPage: number) {
    clearSelection();
    setPageState(Math.max(1, Math.min(nextPage, Math.max(1, pageCount))));
  }

  return {
    rows,
    counts,
    total,
    page,
    pageSize: waitlist.data?.pageSize ?? 25,
    pageCount,
    loading: waitlist.isFetching,
    status,
    search,
    sort,
    busyIds,
    selectedIds,
    selectedRows,
    exporting,
    setSelectedIds,
    clearSelection,
    action,
    bulkAction,
    reload,
    exportCsv,
    changeStatus,
    changeSearch,
    changeSort,
    changePage,
  };
}
