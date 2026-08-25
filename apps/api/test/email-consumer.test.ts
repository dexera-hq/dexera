import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { consumeEmailJob, emailJob } from "./email-test-fixtures";

describe("email queue consumer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders and delivers localized jobs", async () => {
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) =>
        Response.json({ id: "email_test" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "info").mockImplementation(() => undefined);

    const result = await consumeEmailJob(
      emailJob({
        kind: "access.invitation",
        locale: "fr",
        actionUrl: "https://example.com/fr/register?invite=secret",
        idempotencyKey: "invitation-id",
      }),
    );

    expect(result).toMatchObject({ ackAll: false, retryBatch: { retry: false } });
    const payload = z
      .object({ subject: z.string(), html: z.string() })
      .parse(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)));
    expect(payload.subject).toBe("Votre accès Dexera est prêt");
    expect(payload.html).toContain('<html lang="fr">');
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      "idempotency-key": "invitation-id",
    });
  });

  it("acknowledges malformed and permanent failures", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const malformed = await consumeEmailJob({ version: 2, recipient: "secret@example.com" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { name: "validation_error", message: "secret@example.com private-token" },
          { status: 422 },
        ),
      ),
    );
    const permanent = await consumeEmailJob(emailJob());

    expect(malformed.explicitAcks).toEqual(["queue-message-id"]);
    expect(permanent.explicitAcks).toEqual(["queue-message-id"]);
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("secret@example.com");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("private-token");
  });

  it("marks the final transient failure exhausted for DLQ routing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({}, { status: 429 })),
    );
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await consumeEmailJob(emailJob(), 4);

    expect(result.retryMessages).toEqual([{ msgId: "queue-message-id" }]);
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({ event: "email.exhausted", attempt: 4 }),
    );
  });

  it("preserves the provider idempotency key across duplicate deliveries", async () => {
    const fetchMock = vi.fn(
      async (_input: Parameters<typeof fetch>[0], _init?: Parameters<typeof fetch>[1]) =>
        Response.json({ id: "same-email" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const duplicate = emailJob({ idempotencyKey: "stable-logical-event" });

    await consumeEmailJob(duplicate);
    await consumeEmailJob(duplicate, 2);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      expect(call[1]?.headers).toMatchObject({ "idempotency-key": "stable-logical-event" });
    }
  });
});
