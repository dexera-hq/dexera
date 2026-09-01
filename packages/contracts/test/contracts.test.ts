import { describe, expect, it } from "vitest";

import {
  accessConfigResponseSchema,
  accessRoles,
  accessSessionResponseSchema,
  accessStatuses,
  adminWaitlistInputSchema,
  adminWaitlistResponseSchema,
  EMAIL_MAX_LENGTH,
  emailJobKinds,
  emailJobSchema,
  emailNotQueuedResponseSchema,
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
  resendConflictNames,
  resendConflictResponseSchema,
  resendEmailResponseSchema,
  supportedLocales,
  turnstileResponseSchema,
  waitlistEntrySources,
  waitlistStatuses,
} from "../src";

describe("shared contracts", () => {
  it("defines the finite application domains", () => {
    expect(supportedLocales).toEqual(["en", "fr"]);
    expect(accessRoles).toEqual(["admin", "member"]);
    expect(invitationRoles).toEqual(["member"]);
    expect(accessStatuses).toEqual(["active", "revoked"]);
    expect(waitlistStatuses).toEqual(["waiting", "invited", "accepted", "rejected"]);
    expect(waitlistEntrySources).toEqual(["public_waitlist", "direct_invitation"]);
    expect(emailJobKinds).toEqual([
      "waitlist.acknowledgment",
      "access.invitation",
      "auth.email-verification",
      "auth.password-reset",
    ]);
    expect(resendConflictNames).toEqual([
      "concurrent_idempotent_requests",
      "invalid_idempotent_request",
    ]);
  });

  it("strictly validates every email job envelope variant", () => {
    const base = {
      version: 1,
      jobId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      correlationId: "3765fe11-4819-4de0-a887-9f0e327a62ce",
      recipient: "member@example.com",
      locale: "fr",
      idempotencyKey: "logical-event-id",
    };

    for (const kind of emailJobKinds) {
      const job =
        kind === "waitlist.acknowledgment"
          ? { ...base, kind }
          : { ...base, kind, actionUrl: "https://example.com/action?token=secret" };
      expect(emailJobSchema.safeParse(job).success).toBe(true);
    }

    expect(emailJobSchema.safeParse({ ...base, kind: "unknown" }).success).toBe(false);
    expect(
      emailJobSchema.safeParse({ ...base, version: 2, kind: "waitlist.acknowledgment" }).success,
    ).toBe(false);
    expect(
      emailJobSchema.safeParse({
        ...base,
        kind: "access.invitation",
        actionUrl: "not-a-url",
      }).success,
    ).toBe(false);
    expect(
      emailJobSchema.safeParse({
        ...base,
        kind: "access.invitation",
        actionUrl: "javascript:alert(1)",
      }).success,
    ).toBe(false);
    expect(
      emailJobSchema.safeParse({
        ...base,
        recipient: "not-an-email",
        kind: "waitlist.acknowledgment",
      }).success,
    ).toBe(false);
    expect(
      emailJobSchema.safeParse({ ...base, locale: "es", kind: "waitlist.acknowledgment" }).success,
    ).toBe(false);
    expect(emailJobSchema.safeParse({ ...base, kind: "access.invitation" }).success).toBe(false);
    expect(
      emailJobSchema.safeParse({
        ...base,
        kind: "waitlist.acknowledgment",
        actionUrl: "https://example.com/unexpected",
      }).success,
    ).toBe(false);
    expect(
      emailJobSchema.safeParse({
        ...base,
        kind: "waitlist.acknowledgment",
        unexpected: true,
      }).success,
    ).toBe(false);
  });

  it("validates committed email publication failures", () => {
    expect(
      emailNotQueuedResponseSchema.safeParse({
        error: "email_not_queued",
        committed: true,
        resource: { kind: "invitation", id: "invitation-id" },
      }).success,
    ).toBe(true);
    expect(
      emailNotQueuedResponseSchema.safeParse({
        error: "email_not_queued",
        committed: false,
        resource: { kind: "invitation", id: "invitation-id" },
      }).success,
    ).toBe(false);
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
    expect(
      resendConflictResponseSchema.safeParse({ name: "concurrent_idempotent_requests" }).success,
    ).toBe(true);
    expect(resendConflictResponseSchema.safeParse({ name: "unknown_conflict" }).success).toBe(
      false,
    );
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
