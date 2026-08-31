import { account, createDatabase, eq, user } from "@dexera/db";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { finishGoogleFlow, googleUser, startGoogleFlow } from "./google-auth-helpers";
import { mockExternalServices } from "./helpers";

describe("Google sign-in", () => {
  beforeEach(() => mockExternalServices());

  it("does not implicitly create an account", async () => {
    const db = createDatabase(env.DB);
    mockExternalServices({ googleProfile: googleUser("implicit-google@example.com") });

    const response = await finishGoogleFlow(await startGoogleFlow());

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("error=signup_disabled");
    await expect(
      db.query.user.findFirst({ where: eq(user.email, "implicit-google@example.com") }),
    ).resolves.toBeUndefined();
  });

  it("records Google provider failures without logging library error details", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await finishGoogleFlow(await startGoogleFlow());
    const requestId = response.headers.get("x-request-id");

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("error=invalid_code");
    expect(requestId).toBeTruthy();
    expect(consoleError).toHaveBeenCalledWith({
      event: "provider.failed",
      service: "api",
      requestId,
      method: "GET",
      route: "/api/auth/*",
      provider: "google",
      errorClass: "ProviderRequestError",
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("Unexpected external request");
    consoleError.mockRestore();
  });

  it("links only to an existing verified local account", async () => {
    const db = createDatabase(env.DB);
    await db.insert(user).values([
      {
        id: "verified-local-user",
        name: "Verified Local User",
        email: "verified-local@example.com",
        emailVerified: true,
      },
      {
        id: "unverified-local-user",
        name: "Unverified Local User",
        email: "unverified-local@example.com",
        emailVerified: false,
      },
    ]);

    mockExternalServices({ googleProfile: googleUser("verified-local@example.com") });
    const linkedResponse = await finishGoogleFlow(await startGoogleFlow());
    expect(linkedResponse.status).toBe(302);
    await expect(
      db.query.account.findFirst({
        where: eq(account.accountId, "google-verified-local@example.com"),
      }),
    ).resolves.toMatchObject({
      userId: "verified-local-user",
      providerId: "google",
      issuer: "https://accounts.google.com",
    });

    mockExternalServices({ googleProfile: googleUser("unverified-local@example.com") });
    const blockedResponse = await finishGoogleFlow(await startGoogleFlow());
    expect(blockedResponse.status).toBe(302);
    expect(blockedResponse.headers.get("location")).toContain("error=account_not_linked");
    await expect(
      db.query.account.findFirst({
        where: eq(account.accountId, "google-unverified-local@example.com"),
      }),
    ).resolves.toBeUndefined();
  });
});
