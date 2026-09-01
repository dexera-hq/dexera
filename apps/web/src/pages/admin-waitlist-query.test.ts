import { describe, expect, it } from "vitest";

import { adminWaitlistQueryOptions, normalizeAdminWaitlistFilters } from "./admin-waitlist-query";

const base = {
  status: "all" as const,
  search: "",
  page: 1,
  sort: { key: "createdAt" as const, direction: "desc" as const },
};

describe("admin waitlist query", () => {
  it("normalizes search text into stable pagination and sort cache keys", () => {
    expect(
      normalizeAdminWaitlistFilters({
        ...base,
        status: "waiting",
        search: "  member@example.com ",
      }),
    ).toEqual({ ...base, status: "waiting", search: "member@example.com" });

    expect(
      adminWaitlistQueryOptions({ ...base, status: "waiting", search: " member " }).queryKey,
    ).toEqual([
      "admin",
      "waitlist",
      {
        status: "waiting",
        search: "member",
        page: 1,
        sortBy: "createdAt",
        sortDirection: "desc",
      },
    ]);
    expect(adminWaitlistQueryOptions({ ...base, page: 2 }).queryKey).not.toEqual(
      adminWaitlistQueryOptions(base).queryKey,
    );
  });

  it("uses a short stale window for server pagination", () => {
    const options = adminWaitlistQueryOptions(base);
    expect(options.staleTime).toBe(15_000);
    expect(options.queryKey).toContainEqual(expect.objectContaining({ page: 1 }));
  });
});
