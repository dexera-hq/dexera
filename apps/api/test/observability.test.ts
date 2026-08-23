import { describe, expect, it, vi } from "vitest";

import { waitlistAcknowledgment } from "../src/email";
import {
  logFailure,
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

  it("normalizes unsafe error class names", () => {
    const error = new Error("safe message");
    error.name = "customer@example.com";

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
      waitlistAcknowledgment(
        { RESEND_API_KEY: "", RESEND_FROM: "", WEB_ORIGIN: "https://example.com" },
        "customer@example.com",
        "entry-id",
        "en",
      ),
    ).rejects.toMatchObject({
      name: "ConfigurationError",
      message: "Provider request failed",
      provider: "resend",
    });
  });
});
