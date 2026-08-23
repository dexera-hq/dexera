import { describe, expect, it } from "vitest";

import {
  accessConfigResponseSchema,
  accessRoles,
  accessSessionResponseSchema,
  accessStatuses,
  adminWaitlistInputSchema,
  adminWaitlistResponseSchema,
  EMAIL_MAX_LENGTH,
  emailSchema,
  INVITATION_TOKEN_HEADER,
  invitationInspectionInputSchema,
  invitationInspectionResponseSchema,
  invitationRoles,
  INVITATION_TOKEN_MAX_LENGTH,
  invitationTokenSchema,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordSchema,
  REQUEST_ID_HEADER,
  requestIdSchema,
  resendEmailResponseSchema,
  supportedLocales,
  turnstileResponseSchema,
  waitlistStatuses,
} from "../src";

describe("shared contracts", () => {
  it("defines the finite application domains", () => {
    expect(supportedLocales).toEqual(["en", "fr"]);
    expect(accessRoles).toEqual(["admin", "member"]);
    expect(invitationRoles).toEqual(["member"]);
    expect(accessStatuses).toEqual(["active", "revoked"]);
    expect(waitlistStatuses).toEqual(["waiting", "invited", "accepted", "rejected"]);
  });

  it("enforces reusable email, password, and token limits", () => {
    expect(emailSchema.parse(" person@example.com ")).toBe("person@example.com");
    expect(emailSchema.safeParse(`${"a".repeat(EMAIL_MAX_LENGTH)}@example.com`).success).toBe(
      false,
    );
    expect(passwordSchema.safeParse("x".repeat(PASSWORD_MIN_LENGTH - 1)).success).toBe(false);
    expect(passwordSchema.safeParse("x".repeat(PASSWORD_MIN_LENGTH)).success).toBe(true);
    expect(passwordSchema.safeParse("x".repeat(PASSWORD_MAX_LENGTH)).success).toBe(true);
    expect(passwordSchema.safeParse("x".repeat(PASSWORD_MAX_LENGTH + 1)).success).toBe(false);
    expect(invitationTokenSchema.safeParse("x".repeat(INVITATION_TOKEN_MAX_LENGTH)).success).toBe(
      true,
    );
    expect(
      invitationTokenSchema.safeParse("x".repeat(INVITATION_TOKEN_MAX_LENGTH + 1)).success,
    ).toBe(false);
  });

  it("defines and validates the correlation header", () => {
    expect(REQUEST_ID_HEADER).toBe("x-request-id");
    expect(INVITATION_TOKEN_HEADER).toBe("x-dexera-invite-token");
    expect(requestIdSchema.safeParse("f81d4fae-7dec-11d0-a765-00a0c91e6bf6").success).toBe(true);
    expect(requestIdSchema.safeParse("customer@example.com").success).toBe(false);
  });

  it("rejects malformed access and external responses", () => {
    expect(accessConfigResponseSchema.safeParse({ waitlistEnabled: true }).success).toBe(true);
    expect(accessConfigResponseSchema.safeParse({ waitlistEnabled: "true" }).success).toBe(false);
    expect(accessSessionResponseSchema.safeParse({ session: null }).success).toBe(true);
    expect(turnstileResponseSchema.safeParse({ success: true }).success).toBe(true);
    expect(turnstileResponseSchema.safeParse({ success: "true" }).success).toBe(false);
    expect(resendEmailResponseSchema.safeParse({ id: "email-id" }).success).toBe(true);
    expect(resendEmailResponseSchema.safeParse({ id: "" }).success).toBe(false);
  });

  it("validates invitation and serialized admin payload variants", () => {
    expect(invitationInspectionInputSchema.safeParse({ token: "invitation-token" }).success).toBe(
      true,
    );
    expect(
      adminWaitlistInputSchema.safeParse({ status: "waiting", search: "member@example.com" })
        .success,
    ).toBe(true);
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
    expect(
      adminWaitlistResponseSchema.safeParse({
        items: [],
        counts: { waiting: 1 },
        nextCursor: null,
      }).success,
    ).toBe(true);
    expect(
      adminWaitlistResponseSchema.safeParse({
        items: [],
        counts: { unknown: 1 },
        nextCursor: null,
      }).success,
    ).toBe(false);
  });
});
