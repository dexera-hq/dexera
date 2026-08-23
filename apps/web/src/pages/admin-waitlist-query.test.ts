import { describe, expect, it } from "vitest";

import { adminWaitlistQueryOptions, normalizeAdminWaitlistFilters } from "./admin-waitlist-query";

describe("admin waitlist query", () => {
  it("normalizes search text into stable, filter-specific cache keys", () => {
    expect(
      normalizeAdminWaitlistFilters({ status: "waiting", search: "  member@example.com " }),
    ).toEqual({ status: "waiting", search: "member@example.com" });

    expect(adminWaitlistQueryOptions({ status: "waiting", search: " member " }).queryKey).toEqual([
      "admin",
      "waitlist",
      { status: "waiting", search: "member" },
    ]);
    expect(adminWaitlistQueryOptions({ status: "invited", search: "member" }).queryKey).not.toEqual(
      adminWaitlistQueryOptions({ status: "waiting", search: "member" }).queryKey,
    );
  });

  it("uses a short stale window and the response cursor for pagination", () => {
    const options = adminWaitlistQueryOptions({ status: "all", search: "" });
    expect(options.staleTime).toBe(15_000);
    expect(options.initialPageParam).toBeNull();
    expect(
      options.getNextPageParam?.({ items: [], counts: {}, nextCursor: "next" }, [], null, []),
    ).toBe("next");
  });
});
