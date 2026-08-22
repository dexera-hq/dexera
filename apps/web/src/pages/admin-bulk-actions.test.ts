import { describe, expect, it, vi } from "vitest";

import { executeAdminBulkAction } from "./admin-bulk-actions";
import { getAvailableAdminActions, type WaitlistRow } from "./admin-types";

const baseRow: WaitlistRow = {
  id: "waiting",
  email: "waiting@example.com",
  status: "waiting",
  locale: "en",
  createdAt: "2026-08-20T10:00:00.000Z",
  invitation: null,
  user: null,
};

describe("admin bulk actions", () => {
  it("derives row actions from status and access state", () => {
    expect(getAvailableAdminActions(baseRow)).toEqual(["invite", "reject"]);
    expect(
      getAvailableAdminActions({
        ...baseRow,
        id: "accepted",
        status: "accepted",
        user: {
          id: "member",
          email: "member@example.com",
          role: "member",
          accessStatus: "active",
          locale: "en",
        },
      }),
    ).toEqual(["pause-access"]);
  });

  it("reports successful, skipped, and failed rows without short-circuiting", async () => {
    const rows: WaitlistRow[] = [
      baseRow,
      { ...baseRow, id: "rejected", email: "rejected@example.com", status: "rejected" },
      { ...baseRow, id: "invited", email: "invited@example.com", status: "invited" },
    ];
    const execute = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("failed"));

    await expect(executeAdminBulkAction(rows, "invite", execute)).resolves.toEqual({
      success: 1,
      skipped: 1,
      failed: 1,
      targetIds: ["waiting", "rejected"],
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenNthCalledWith(1, {
      path: "/admin/waitlist/waiting/invite",
    });
  });
});
