import { z } from "zod";

export const healthResponseSchema = z
  .object({ status: z.literal("ok"), service: z.literal("api") })
  .strict();
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const readinessResponseSchema = z
  .object({
    status: z.literal("ready"),
    service: z.literal("api"),
    dependencies: z.object({ d1: z.literal("ok") }).strict(),
  })
  .strict();
export type ReadinessResponse = z.infer<typeof readinessResponseSchema>;

export const accessConfigResponseSchema = z.object({ waitlistEnabled: z.boolean() }).strict();
export type AccessConfigResponse = z.infer<typeof accessConfigResponseSchema>;
