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
      filtered: (
        status: string,
        search: string,
        page: number,
        sortBy: string,
        sortDirection: string,
      ) => ["admin", "waitlist", { status, search, page, sortBy, sortDirection }] as const,
    },
  },
};
