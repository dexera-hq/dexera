import { afterEach, describe, expect, it, vi } from "vitest";

import { sendEmail } from "../src/email";
import { consumeEmailJob, emailJob } from "./email-test-fixtures";

describe("email provider delivery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([408, 429, 500, 503])("retries HTTP %s responses with bounded delay", async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({}, { status })),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await consumeEmailJob(emailJob(), 2);

    expect(result.retryMessages).toEqual([{ msgId: "queue-message-id" }]);
    expect(result.retryOptions).toEqual([{ delaySeconds: 300 }]);
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "email.retrying",
        jobId: "3765fe11-4819-4de0-a887-9f0e327a62ce",
        attempt: 2,
        errorClass: "RetryableProviderResponseError",
      }),
    );
  });

  it("retries concurrent idempotent requests", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ name: "concurrent_idempotent_requests" }, { status: 409 })),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await consumeEmailJob(emailJob());

    expect(result.retryOptions).toEqual([{ delaySeconds: 60 }]);
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({ errorClass: "RetryableProviderResponseError" }),
    );
  });

  it("acknowledges invalid idempotent requests as permanent failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ name: "invalid_idempotent_request" }, { status: 409 })),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await consumeEmailJob(emailJob());

    expect(result.explicitAcks).toEqual(["queue-message-id"]);
    expect(result.retryMessages).toEqual([]);
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({ errorClass: "PermanentProviderResponseError" }),
    );
  });

  it("fails closed by retrying malformed conflict responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ unexpected: true }, { status: 409 })),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await consumeEmailJob(emailJob());

    expect(result.retryOptions).toEqual([{ delaySeconds: 60 }]);
  });

  it.each([
    ["network failures", () => Promise.reject(new Error("private network detail")), "NetworkError"],
    [
      "malformed successful responses",
      () => Promise.resolve(Response.json({ unexpected: true })),
      "ResponseValidationError",
    ],
  ])("retries %s", async (_case, response, errorClass) => {
    vi.stubGlobal("fetch", vi.fn(response));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await consumeEmailJob(emailJob());

    expect(result.retryOptions).toEqual([{ delaySeconds: 60 }]);
    expect(consoleError).toHaveBeenCalledWith(expect.objectContaining({ errorClass }));
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("private network detail");
  });

  it("uses an explicitly configured Resend API URL", async () => {
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) =>
        Response.json({ id: "email_test" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await sendEmail(
      {
        RESEND_API_KEY: "test-key",
        RESEND_API_URL: "http://127.0.0.1:8790/",
        RESEND_FROM: "Dexera <test@example.com>",
        WEB_ORIGIN: "http://localhost:5173",
      },
      {
        to: "member@example.com",
        locale: "en",
        subject: "Subject",
        heading: "Heading",
        body: "Body",
        idempotencyKey: "email-test",
      },
    );

    expect(fetchMock).toHaveBeenCalledWith(
      new URL("http://127.0.0.1:8790/emails"),
      expect.objectContaining({ method: "POST" }),
    );
  });
});
