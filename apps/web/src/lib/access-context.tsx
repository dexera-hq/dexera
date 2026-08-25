import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext } from "react";

import {
  accessConfigQueryOptions,
  accessSessionQueryOptions,
  type AccessUser,
} from "./access-queries";
import { useApplicationApi } from "./application-api-service";
import { refreshAccess } from "./query-client";

export type { AccessUser } from "./access-queries";

export type AccessState = {
  loading: boolean;
  waitlistEnabled: boolean;
  user: AccessUser | null;
  refresh: () => Promise<void>;
};

const AccessContext = createContext<AccessState | null>(null);

export function AccessProvider({ children }: { children: ReactNode }) {
  const api = useApplicationApi();
  const queryClient = useQueryClient();
  const [config, access] = useQueries({
    queries: [accessConfigQueryOptions(api), accessSessionQueryOptions(api)],
  });

  const refresh = useCallback(async () => {
    await refreshAccess(queryClient, api);
  }, [api, queryClient]);

  const loading = config.isPending || access.isPending;
  const waitlistEnabled = config.data?.waitlistEnabled ?? true;
  const user = access.data?.session?.user ?? null;

  return (
    <AccessStateProvider value={{ loading, waitlistEnabled, user, refresh }}>
      {children}
    </AccessStateProvider>
  );
}

export function AccessStateProvider({
  children,
  value,
}: {
  children: ReactNode;
  value: AccessState;
}) {
  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

export function useAccess() {
  const context = useContext(AccessContext);
  if (!context) throw new Error("useAccess must be used inside AccessProvider");
  return context;
}
