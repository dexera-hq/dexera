import { describe, expect, it, vi } from "vitest";

import { sendEmail } from "../src/email";
import {
  logFailure,
  logEmailEvent,
  normalizeErrorClass,
  observeBackgroundTask,
  ProviderError,
} from "../src/observability";

describe("structured observability", () => {
  it("emits only allowlisted fields", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secret = "Bearer secret-token customer@example.com";

    logFailure({
      event: "request.failed",
      requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      method: "post",
      route: "/waitlist",
      status: 500,
      provider: "resend",
      error: new Error(secret),
    });

    expect(consoleError).toHaveBeenCalledWith({
      event: "request.failed",
      service: "api",
      requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      method: "POST",
      route: "/waitlist",
      status: 500,
      provider: "resend",
      errorClass: "Error",
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(secret);
    consoleError.mockRestore();
  });

  it("emits only allowlisted email lifecycle metadata", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secret = "member@example.com private-token https://example.com/?token=private";

    logEmailEvent({
      event: "email.retrying",
      requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      jobId: "3765fe11-4819-4de0-a887-9f0e327a62ce",
      kind: "auth.password-reset",
      attempt: 2,
      provider: "resend",
      error: new Error(secret),
    });

    expect(consoleError).toHaveBeenCalledWith({
      event: "email.retrying",
      service: "api",
      requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      jobId: "3765fe11-4819-4de0-a887-9f0e327a62ce",
      kind: "auth.password-reset",
      attempt: 2,
      provider: "resend",
      errorClass: "Error",
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(secret);
    consoleError.mockRestore();
  });

  it("normalizes unsafe error class names", () => {
    const error = new Error("safe message");
    error.name = "customer@example.com";

    expect(normalizeErrorClass("ProviderError")).toBe("ProviderError");
    expect(normalizeErrorClass(error)).toBe("UnknownError");
  });

  it("logs and consumes background task failures", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const task = observeBackgroundTask(
      Promise.reject(new ProviderError("resend", "EmailDeliveryError")),
      {
        requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
        method: "POST",
        route: "/waitlist",
      },
    );

    await expect(task).resolves.toBeUndefined();
    expect(consoleError).toHaveBeenCalledWith({
      event: "background.failed",
      service: "api",
      requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      method: "POST",
      route: "/waitlist",
      provider: "resend",
      errorClass: "EmailDeliveryError",
    });
    consoleError.mockRestore();
  });

  it("turns Resend configuration failures into safe provider errors", async () => {
    await expect(
      sendEmail(
        { RESEND_API_KEY: "", RESEND_FROM: "", WEB_ORIGIN: "https://example.com" },
        {
          to: "customer@example.com",
          subject: "Subject",
          heading: "Heading",
          body: "Body",
          idempotencyKey: "entry-id",
          locale: "en",
        },
      ),
    ).rejects.toMatchObject({
      name: "ConfigurationError",
      message: "Provider request failed",
      provider: "resend",
    });
  });
});
