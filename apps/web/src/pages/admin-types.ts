import type { Locale } from "@dexera/localization";
import type { ReactNode } from "react";

import type { ButtonState } from "@/components/stateful-button";
import { m } from "@/lib/i18n";

export type Role = "member" | "tester";
export type Status = "waiting" | "invited" | "accepted" | "rejected";
export type StatusFilter = "all" | Status;
export type SortState = { key: string; direction: "asc" | "desc" };

export type WaitlistRow = {
  id: string;
  email: string;
  status: Status;
  locale: Locale;
  createdAt: string;
  invitation: null | {
    id: string;
    role: Role;
    expiresAt: string;
    usedAt: string | null;
    revokedAt: string | null;
    locale: Locale;
  };
  user: null | {
    id: string;
    email: string;
    role: "admin" | Role;
    accessStatus: "active" | "revoked";
    locale: Locale;
  };
};

export type WaitlistResponse = {
  items: WaitlistRow[];
  counts: Partial<Record<Status, number>>;
  nextCursor: string | null;
};

export type AdminColumn = {
  key: string;
  header: ReactNode;
  sortable?: boolean;
  width?: string;
  cell: (row: WaitlistRow) => ReactNode;
  sortValue?: (row: WaitlistRow) => string | number;
};

export type AdminAction = (
  id: string,
  path: string,
  body?: unknown,
  method?: string,
) => Promise<void>;

export type InviteFormState = {
  email: string;
  error: string;
  role: Role;
  state: ButtonState;
};

export const statuses: Array<{ value: StatusFilter; label: () => string }> = [
  { value: "all", label: m.admin_all },
  { value: "waiting", label: m.admin_waiting },
  { value: "invited", label: m.common_invited },
  { value: "accepted", label: m.admin_accepted },
  { value: "rejected", label: m.admin_rejected },
];
