import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext } from "react";

import {
  accessConfigQueryOptions,
  accessSessionQueryOptions,
  type AccessUser,
} from "./access-queries";
import { refreshAccess } from "./query-client";

export type { AccessUser } from "./access-queries";

type AccessState = {
  loading: boolean;
  waitlistEnabled: boolean;
  user: AccessUser | null;
  refresh: () => Promise<void>;
};

const AccessContext = createContext<AccessState | null>(null);

export function AccessProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [config, access] = useQueries({
    queries: [accessConfigQueryOptions(), accessSessionQueryOptions()],
  });

  const refresh = useCallback(async () => {
    await refreshAccess(queryClient);
  }, [queryClient]);

  const loading = config.isPending || access.isPending;
  const waitlistEnabled = config.data?.waitlistEnabled ?? true;
  const user = access.data?.session?.user ?? null;

  return (
    <AccessContext.Provider value={{ loading, waitlistEnabled, user, refresh }}>
      {children}
    </AccessContext.Provider>
  );
}

export function useAccess() {
  const context = useContext(AccessContext);
  if (!context) throw new Error("useAccess must be used inside AccessProvider");
  return context;
}
