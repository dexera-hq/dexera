import { describe, expect, it } from "vitest";

import { accessConfigResponseSchema, healthResponseSchema, readinessResponseSchema } from "../src";

describe("production response contracts", () => {
  it("strictly validates health, readiness, and access configuration", () => {
    expect(healthResponseSchema.safeParse({ status: "ok", service: "api" }).success).toBe(true);
    expect(
      readinessResponseSchema.safeParse({
        status: "ready",
        service: "api",
        dependencies: { d1: "ok" },
      }).success,
    ).toBe(true);
    expect(accessConfigResponseSchema.safeParse({ waitlistEnabled: true }).success).toBe(true);

    expect(
      healthResponseSchema.safeParse({ status: "ok", service: "api", extra: true }).success,
    ).toBe(false);
    expect(
      readinessResponseSchema.safeParse({
        status: "ready",
        service: "api",
        dependencies: { d1: "ok", extra: true },
      }).success,
    ).toBe(false);
    expect(
      accessConfigResponseSchema.safeParse({ waitlistEnabled: true, extra: true }).success,
    ).toBe(false);
  });
});
