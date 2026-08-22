import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { apiFetch } from "@/lib/api";
import { humanizeError } from "@/lib/errors";
import { m } from "@/lib/i18n";

import { executeAdminBulkAction } from "./admin-bulk-actions";
import { executeAdminRequest, updateBusyIds } from "./admin-requests";
import {
  type AdminAction,
  type AdminBulkAction,
  getAdminActionRequest,
  type Status,
  type StatusFilter,
  type WaitlistResponse,
  type WaitlistRow,
} from "./admin-types";

export function useAdminWaitlist() {
  const [rows, setRows] = useState<WaitlistRow[]>([]);
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const requestController = useRef<AbortController | null>(null);
  const loadingMore = useRef(false);

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.includes(row.id)),
    [rows, selectedIds],
  );

  const load = useCallback(
    async (cursor?: string, append = false) => {
      if (append && loadingMore.current) return;
      requestController.current?.abort();
      const controller = new AbortController();
      requestController.current = controller;
      loadingMore.current = append;
      setLoading(true);

      const parameters = new URLSearchParams({ limit: "25" });
      if (status !== "all") parameters.set("status", status);
      if (search.trim()) parameters.set("search", search.trim());
      if (cursor) parameters.set("cursor", cursor);

      try {
        const result = await apiFetch<WaitlistResponse>(`/admin/waitlist?${parameters}`, {
          signal: controller.signal,
        });
        setRows((current) => (append ? [...current, ...result.items] : result.items));
        setCounts(result.counts);
        setNextCursor(result.nextCursor);
      } catch (error) {
        if (!(error instanceof Error && error.name === "AbortError")) {
          toast.error(m.admin_load_failed(), { description: humanizeError(error) });
        }
      } finally {
        if (requestController.current === controller) {
          requestController.current = null;
          setLoading(false);
        }
        if (append) loadingMore.current = false;
      }
    },
    [search, status],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 220);
    return () => {
      window.clearTimeout(timer);
      requestController.current?.abort();
    };
  }, [load]);

  const action = useCallback<AdminAction>(
    async (row, kind) => {
      const request = getAdminActionRequest(row, kind);
      if (!request) return;
      updateBusyIds(setBusyIds, [row.id], true);
      try {
        await executeAdminRequest(request);
        setSelectedIds((current) => current.filter((id) => id !== row.id));
        toast.success(m.admin_action_completed());
        await load();
      } catch (error) {
        toast.error(m.admin_action_failed(), { description: humanizeError(error) });
      } finally {
        updateBusyIds(setBusyIds, [row.id], false);
      }
    },
    [load],
  );

  const bulkAction = useCallback<AdminBulkAction>(
    async (selected, kind) => {
      const eligibleIds = selected
        .filter((row) => getAdminActionRequest(row, kind))
        .map((row) => row.id);
      if (!eligibleIds.length) return;

      updateBusyIds(setBusyIds, eligibleIds, true);
      const result = await executeAdminBulkAction(selected, kind, executeAdminRequest);
      setSelectedIds([]);
      await load();
      updateBusyIds(setBusyIds, result.targetIds, false);

      const message = m.admin_bulk_result(result);
      if (result.failed === 0) toast.success(message);
      else if (result.success === 0) toast.error(message);
      else toast.warning(message);
    },
    [load],
  );

  const loadMore = useCallback((cursor: string) => load(cursor, true), [load]);
  const reload = useCallback(() => load(), [load]);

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
    loading,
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
