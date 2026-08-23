export const queryKeys = {
  access: {
    all: ["access"] as const,
    config: ["access", "config"] as const,
    session: ["access", "session"] as const,
  },
  invitations: {
    all: ["invitations"] as const,
    inspect: (token: string) => ["invitations", "inspect", token] as const,
  },
  admin: {
    all: ["admin"] as const,
    waitlist: {
      all: ["admin", "waitlist"] as const,
      filtered: (status: string, search: string) =>
        ["admin", "waitlist", { status, search }] as const,
    },
  },
};
