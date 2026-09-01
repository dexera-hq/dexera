import type { AdminWaitlistInput } from "@dexera/contracts";
import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import { applicationApi } from "@/lib/api";
import type { ApplicationApi } from "@/lib/application-services";
import { queryKeys } from "@/lib/query-keys";

import type { SortState, StatusFilter } from "./admin-types";

export const ADMIN_WAITLIST_PAGE_SIZE = 25;

export type AdminWaitlistFilters = {
  status: StatusFilter;
  search: string;
  page: number;
  sort: SortState;
};

export function normalizeAdminWaitlistFilters(filters: AdminWaitlistFilters) {
  return { ...filters, search: filters.search.trim() };
}

export function adminWaitlistQueryOptions(
  filters: AdminWaitlistFilters,
  api: ApplicationApi = applicationApi,
) {
  const normalized = normalizeAdminWaitlistFilters(filters);

  return queryOptions({
    queryKey: queryKeys.admin.waitlist.filtered(
      normalized.status,
      normalized.search,
      normalized.page,
      normalized.sort.key,
      normalized.sort.direction,
    ),
    queryFn: ({ signal }) => {
      const input: AdminWaitlistInput = {
        page: normalized.page,
        pageSize: ADMIN_WAITLIST_PAGE_SIZE,
        sortBy: normalized.sort.key,
        sortDirection: normalized.sort.direction,
      };
      if (normalized.status !== "all") input.status = normalized.status;
      if (normalized.search) input.search = normalized.search;
      return api.getAdminWaitlist(input, signal);
    },
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}
