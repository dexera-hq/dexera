import type {
  AccessConfigResponse,
  AccessSessionResponse,
  AccessUser as ContractAccessUser,
} from "@dexera/contracts";
import { queryOptions } from "@tanstack/react-query";

import { applicationApi } from "./api";
import { queryKeys } from "./query-keys";

export type AccessUser = ContractAccessUser;
export type AccessConfig = AccessConfigResponse;
export type AccessSession = AccessSessionResponse;

export function accessConfigQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.access.config,
    queryFn: ({ signal }) => applicationApi.getAccessConfig(signal),
    staleTime: 5 * 60_000,
  });
}

export function accessSessionQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.access.session,
    queryFn: ({ signal }) => applicationApi.getAccessSession(signal),
  });
}
