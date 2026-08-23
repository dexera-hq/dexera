import type { Locale } from "@dexera/localization";
import { queryOptions } from "@tanstack/react-query";

import { apiFetch } from "./api";
import { queryKeys } from "./query-keys";

export type AccessUser = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "member";
  accessStatus: "active" | "revoked";
  locale: Locale;
};

export type AccessConfig = { waitlistEnabled: boolean };
export type AccessSession = { session: { user: AccessUser } | null };

export function accessConfigQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.access.config,
    queryFn: ({ signal }) => apiFetch<AccessConfig>("/access/config", { signal }),
    staleTime: 5 * 60_000,
  });
}

export function accessSessionQueryOptions() {
  return queryOptions({
    queryKey: queryKeys.access.session,
    queryFn: ({ signal }) => apiFetch<AccessSession>("/access/me", { signal }),
  });
}
