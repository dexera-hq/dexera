import { describe, expect, it } from "vitest";

import { adminInvitationRoutes } from "../src/admin-invitation-routes";
import { adminUserRoutes } from "../src/admin-user-routes";
import { adminWaitlistRoutes } from "../src/admin-waitlist-routes";

function jsonRequest(path: string, body: string) {
  return new Request(`http://example.com${path}`, {
    method: path.includes("/users/") ? "PATCH" : "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

describe("request validation", () => {
  it.each(["not-json", "{}", JSON.stringify({ email: "invalid" })])(
    "preserves direct invitation errors for %s",
    async (body) => {
      const response = await adminInvitationRoutes.request(jsonRequest("/invitations", body));

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid_email" });
    },
  );

  it.each(["not-json", "{}", JSON.stringify({ status: "paused" })])(
    "preserves access update errors for %s",
    async (body) => {
      const response = await adminUserRoutes.request(jsonRequest("/users/member/access", body));

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid_access_status" });
    },
  );

  it.each([
    "not-json",
    JSON.stringify({ status: "unknown" }),
    JSON.stringify({ page: 0 }),
    JSON.stringify({ pageSize: 101 }),
    JSON.stringify({ sortBy: "name" }),
  ])("rejects invalid waitlist queries for %s", async (body) => {
    const response = await adminWaitlistRoutes.request(jsonRequest("/waitlist", body));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_query" });
  });
});
