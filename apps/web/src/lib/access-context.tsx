import type { Locale } from "@dexera/localization";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

import { apiFetch } from "./api";

export type AccessUser = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "tester" | "member";
  accessStatus: "active" | "revoked";
  locale: Locale;
};

type AccessState = {
  loading: boolean;
  waitlistEnabled: boolean;
  user: AccessUser | null;
  refresh: () => Promise<void>;
};

const AccessContext = createContext<AccessState | null>(null);

export function AccessProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [waitlistEnabled, setWaitlistEnabled] = useState(true);
  const [user, setUser] = useState<AccessUser | null>(null);

  const refresh = useCallback(async () => {
    const [config, access] = await Promise.all([
      apiFetch<{ waitlistEnabled: boolean }>("/access/config"),
      apiFetch<{ session: { user: AccessUser } | null }>("/access/me"),
    ]);
    setWaitlistEnabled(config.waitlistEnabled);
    setUser(access.session?.user ?? null);
  }, []);

  useEffect(() => {
    void refresh()
      .catch(() => {
        setWaitlistEnabled(true);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [refresh]);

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
