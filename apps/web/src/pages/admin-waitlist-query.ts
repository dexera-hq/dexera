import type { AdminWaitlistInput } from "@dexera/contracts";
import { infiniteQueryOptions, keepPreviousData } from "@tanstack/react-query";

import { applicationApi } from "@/lib/api";
import type { ApplicationApi } from "@/lib/application-services";
import { queryKeys } from "@/lib/query-keys";

import type { StatusFilter } from "./admin-types";

export type AdminWaitlistFilters = {
  status: StatusFilter;
  search: string;
};

export function normalizeAdminWaitlistFilters(filters: AdminWaitlistFilters) {
  return { status: filters.status, search: filters.search.trim() };
}

function firstPageParam(): string | null {
  return null;
}

export function adminWaitlistQueryOptions(
  filters: AdminWaitlistFilters,
  api: ApplicationApi = applicationApi,
) {
  const normalized = normalizeAdminWaitlistFilters(filters);

  return infiniteQueryOptions({
    queryKey: queryKeys.admin.waitlist.filtered(normalized.status, normalized.search),
    initialPageParam: firstPageParam(),
    queryFn: ({ pageParam, signal }) => {
      const input: AdminWaitlistInput = { limit: "25" };
      if (normalized.status !== "all") input.status = normalized.status;
      if (normalized.search) input.search = normalized.search;
      if (pageParam) input.cursor = pageParam;
      return api.getAdminWaitlist(input, signal);
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}
