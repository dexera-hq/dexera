import { describe, expect, it } from "vitest";

import {
  adminWaitlistInputSchema,
  adminWaitlistResponseSchema,
  invitationInspectionInputSchema,
  invitationInspectionResponseSchema,
} from "../src";

describe("admin contracts", () => {
  it("validates invitation inspection payload variants", () => {
    expect(invitationInspectionInputSchema.safeParse({ token: "invitation-token" }).success).toBe(
      true,
    );
    expect(invitationInspectionResponseSchema.safeParse({ valid: false }).success).toBe(true);
    expect(
      invitationInspectionResponseSchema.safeParse({
        valid: true,
        email: "member@example.com",
        role: "member",
        locale: "fr",
        expiresAt: "2026-08-30T12:00:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("validates waitlist queries and serialized responses", () => {
    expect(
      adminWaitlistInputSchema.safeParse({ status: "waiting", search: "member@example.com" })
        .success,
    ).toBe(true);
    expect(
      adminWaitlistResponseSchema.safeParse({
        items: [],
        counts: { waiting: 1 },
        total: 1,
        page: 1,
        pageSize: 25,
        pageCount: 1,
      }).success,
    ).toBe(true);
    expect(
      adminWaitlistResponseSchema.safeParse({
        items: [],
        counts: { unknown: 1 },
        total: 1,
        page: 1,
        pageSize: 25,
        pageCount: 1,
      }).success,
    ).toBe(false);
    expect(adminWaitlistInputSchema.safeParse({ page: 0 }).success).toBe(false);
    expect(adminWaitlistInputSchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(adminWaitlistInputSchema.safeParse({ status: "unknown" }).success).toBe(false);
    expect(adminWaitlistInputSchema.safeParse({ sortBy: "name" }).success).toBe(false);
    expect(adminWaitlistInputSchema.safeParse({ sortDirection: "sideways" }).success).toBe(false);
  });
});
