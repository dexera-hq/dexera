import type {
  AccessConfigResponse,
  AccessSessionResponse,
  AccessUser as ContractAccessUser,
} from "@dexera/contracts";
import { queryOptions } from "@tanstack/react-query";

import { applicationApi } from "./api";
import type { ApplicationApi } from "./application-services";
import { queryKeys } from "./query-keys";

export type AccessUser = ContractAccessUser;
export type AccessConfig = AccessConfigResponse;
export type AccessSession = AccessSessionResponse;

export function accessConfigQueryOptions(api: ApplicationApi = applicationApi) {
  return queryOptions({
    queryKey: queryKeys.access.config,
    queryFn: ({ signal }) => api.getAccessConfig(signal),
    staleTime: 5 * 60_000,
  });
}

export function accessSessionQueryOptions(api: ApplicationApi = applicationApi) {
  return queryOptions({
    queryKey: queryKeys.access.session,
    queryFn: ({ signal }) => api.getAccessSession(signal),
  });
}
