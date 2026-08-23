import type { EmailJob } from "@dexera/contracts";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  accessInvitationEmail,
  passwordResetEmail,
  verificationEmail,
  waitlistAcknowledgment,
} from "../src/email";
import { correlationId } from "./email-test-fixtures";

describe("email queue producer", () => {
  afterEach(() => vi.restoreAllMocks());

  it("publishes strict localized jobs with stable idempotency keys", async () => {
    const send = vi.fn(async () => ({
      metadata: { metrics: { backlogCount: 1, backlogBytes: 1 } },
    }));
    const bindings = { ...env, EMAIL_QUEUE: { send } as unknown as Queue<EmailJob> };
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    await waitlistAcknowledgment(bindings, "member@example.com", "entry-id", "fr", correlationId);
    await accessInvitationEmail(
      bindings,
      "member@example.com",
      "private token",
      "invitation-id",
      "fr",
      correlationId,
    );
    await verificationEmail(
      bindings,
      "member@example.com",
      "https://example.com/verify?token=private",
      "verification-token",
      "en",
      correlationId,
    );
    await passwordResetEmail(
      bindings,
      "member@example.com",
      "https://example.com/reset?token=private",
      "reset-token",
      "en",
      correlationId,
    );

    expect(send).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        version: 1,
        correlationId,
        kind: "waitlist.acknowledgment",
        locale: "fr",
        idempotencyKey: "waitlist-entry-id",
      }),
      { contentType: "json" },
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        kind: "access.invitation",
        actionUrl: "http://localhost:5173/fr/register?invite=private%20token",
        idempotencyKey: "invitation-invitation-id",
      }),
      { contentType: "json" },
    );
    expect(send).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        kind: "auth.email-verification",
        idempotencyKey: "verify-verification-token",
      }),
      { contentType: "json" },
    );
    expect(send).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        kind: "auth.password-reset",
        idempotencyKey: "password-reset-reset-token",
      }),
      { contentType: "json" },
    );
  });
});
