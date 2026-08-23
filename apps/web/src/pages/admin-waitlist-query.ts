import { infiniteQueryOptions, keepPreviousData } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

import type { StatusFilter, WaitlistResponse } from "./admin-types";

export type AdminWaitlistFilters = {
  status: StatusFilter;
  search: string;
};

export function normalizeAdminWaitlistFilters(filters: AdminWaitlistFilters) {
  return { status: filters.status, search: filters.search.trim() };
}

export function adminWaitlistQueryOptions(filters: AdminWaitlistFilters) {
  const normalized = normalizeAdminWaitlistFilters(filters);

  return infiniteQueryOptions({
    queryKey: queryKeys.admin.waitlist.filtered(normalized.status, normalized.search),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const parameters = new URLSearchParams({ limit: "25" });
      if (normalized.status !== "all") parameters.set("status", normalized.status);
      if (normalized.search) parameters.set("search", normalized.search);
      if (pageParam) parameters.set("cursor", pageParam);
      return apiFetch<WaitlistResponse>(`/admin/waitlist?${parameters}`, { signal });
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}
