import { infiniteQueryOptions, keepPreviousData } from "@tanstack/react-query";

import { applicationApi } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

import type { StatusFilter } from "./admin-types";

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
      return applicationApi.getAdminWaitlist(
        {
          limit: "25",
          ...(normalized.status === "all" ? {} : { status: normalized.status }),
          ...(normalized.search ? { search: normalized.search } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      );
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}
