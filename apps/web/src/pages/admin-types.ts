import type { ButtonState } from "@/components/motion/button";

export type Role = "member" | "tester";
export type Status = "waiting" | "invited" | "accepted" | "rejected";
export type StatusFilter = "all" | Status;

export type WaitlistRow = {
  id: string;
  email: string;
  status: Status;
  createdAt: string;
  invitation: null | {
    id: string;
    role: Role;
    expiresAt: string;
    usedAt: string | null;
    revokedAt: string | null;
  };
  user: null | {
    id: string;
    email: string;
    role: "admin" | Role;
    accessStatus: "active" | "revoked";
  };
};

export type WaitlistResponse = {
  items: WaitlistRow[];
  counts: Partial<Record<Status, number>>;
  nextCursor: string | null;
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

export const statuses: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "waiting", label: "Waiting" },
  { value: "invited", label: "Invited" },
  { value: "accepted", label: "Accepted" },
  { value: "rejected", label: "Rejected" },
];
