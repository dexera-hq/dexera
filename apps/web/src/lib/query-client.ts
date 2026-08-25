import { QueryClient } from "@tanstack/react-query";

import { accessConfigQueryOptions, accessSessionQueryOptions } from "./access-queries";
import { ApiError } from "./api";
import { applicationApi } from "./api";
import type { ApplicationApi } from "./application-services";
import { queryKeys } from "./query-keys";

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 10 * 60_000,
        refetchOnMount: true,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
        retry(failureCount, error) {
          if (error.name === "AbortError") return false;
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 1;
        },
      },
      mutations: { retry: false },
    },
  });
}

export async function refreshAccess(
  queryClient: QueryClient,
  api: ApplicationApi = applicationApi,
) {
  await Promise.all([
    queryClient.fetchQuery({ ...accessConfigQueryOptions(api), staleTime: 0 }),
    queryClient.fetchQuery({ ...accessSessionQueryOptions(api), staleTime: 0 }),
  ]);
}

export async function refreshAccessSession(
  queryClient: QueryClient,
  api: ApplicationApi = applicationApi,
) {
  await queryClient.fetchQuery({ ...accessSessionQueryOptions(api), staleTime: 0 });
}

export async function resetAdminWaitlist(queryClient: QueryClient) {
  await queryClient.resetQueries({ queryKey: queryKeys.admin.waitlist.all });
}

export async function clearPrivateQueries(queryClient: QueryClient) {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: queryKeys.admin.all }),
    queryClient.cancelQueries({ queryKey: queryKeys.access.session }),
  ]);
  queryClient.removeQueries({ queryKey: queryKeys.admin.all });
  queryClient.setQueryData(queryKeys.access.session, { session: null });
}
