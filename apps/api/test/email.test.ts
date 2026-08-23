import { afterEach, describe, expect, it, vi } from "vitest";

import { sendEmail } from "../src/email";

describe("email provider configuration", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses an explicitly configured Resend API URL", async () => {
    const fetchMock = vi.fn(async () => Response.json({ id: "email_test" }));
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
