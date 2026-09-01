import { z } from "zod";

export * from "./configuration.ts";
export * from "./production-responses.ts";

export const supportedLocales = ["en", "fr"] as const;
export const accessRoles = ["admin", "member"] as const;
export const invitationRoles = ["member"] as const;
export const accessStatuses = ["active", "revoked"] as const;
export const waitlistStatuses = ["waiting", "invited", "accepted", "rejected"] as const;
export const waitlistEntrySources = ["public_waitlist", "direct_invitation"] as const;
export const adminWaitlistSortFields = ["email", "createdAt", "status", "source"] as const;
export const sortDirections = ["asc", "desc"] as const;
export const adminWaitlistAccessStates = [
  "not_invited",
  "pending",
  "expired",
  "revoked",
  "active",
  "paused",
] as const;
export const emailJobKinds = [
  "waitlist.acknowledgment",
  "access.invitation",
  "auth.email-verification",
  "auth.password-reset",
] as const;
export const emailCommittedResourceKinds = ["invitation", "waitlist_entry"] as const;
export const resendConflictNames = [
  "concurrent_idempotent_requests",
  "invalid_idempotent_request",
] as const;

export type Locale = (typeof supportedLocales)[number];
export type AccessRole = (typeof accessRoles)[number];
export type InvitationRole = (typeof invitationRoles)[number];
export type AccessStatus = (typeof accessStatuses)[number];
export type WaitlistStatus = (typeof waitlistStatuses)[number];
export type WaitlistEntrySource = (typeof waitlistEntrySources)[number];
export type AdminWaitlistSortField = (typeof adminWaitlistSortFields)[number];
export type SortDirection = (typeof sortDirections)[number];
export type AdminWaitlistAccessState = (typeof adminWaitlistAccessStates)[number];
export type EmailJobKind = (typeof emailJobKinds)[number];
export type EmailCommittedResourceKind = (typeof emailCommittedResourceKinds)[number];
export type ResendConflictName = (typeof resendConflictNames)[number];

export const validationCodes = {
  invalidEmail: "invalid_email",
  passwordTooShort: "password_too_short",
  passwordTooLong: "password_too_long",
  invalidInvitationToken: "invalid_invitation_token",
  invalidTurnstileToken: "invalid_turnstile_token",
} as const;

export type ValidationCode = (typeof validationCodes)[keyof typeof validationCodes];

export const EMAIL_MAX_LENGTH = 320;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const INVITATION_TOKEN_MAX_LENGTH = 256;
export const TURNSTILE_TOKEN_MAX_LENGTH = 2048;
export const REQUEST_ID_HEADER = "x-request-id";
export const INVITATION_TOKEN_HEADER = "x-dexera-invite-token";

export const localeSchema = z.enum(supportedLocales);
export const accessRoleSchema = z.enum(accessRoles);
export const invitationRoleSchema = z.enum(invitationRoles);
export const accessStatusSchema = z.enum(accessStatuses);
export const waitlistStatusSchema = z.enum(waitlistStatuses);
export const waitlistEntrySourceSchema = z.enum(waitlistEntrySources);
export const adminWaitlistSortFieldSchema = z.enum(adminWaitlistSortFields);
export const sortDirectionSchema = z.enum(sortDirections);
export const adminWaitlistAccessStateSchema = z.enum(adminWaitlistAccessStates);

export const emailSchema = z
  .string()
  .trim()
  .email({ error: validationCodes.invalidEmail })
  .max(EMAIL_MAX_LENGTH, { error: validationCodes.invalidEmail });
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, { error: validationCodes.passwordTooShort })
  .max(PASSWORD_MAX_LENGTH, { error: validationCodes.passwordTooLong });
export const invitationTokenSchema = z
  .string()
  .min(1, { error: validationCodes.invalidInvitationToken })
  .max(INVITATION_TOKEN_MAX_LENGTH, { error: validationCodes.invalidInvitationToken });
export const turnstileTokenSchema = z
  .string()
  .min(1, { error: validationCodes.invalidTurnstileToken })
  .max(TURNSTILE_TOKEN_MAX_LENGTH, { error: validationCodes.invalidTurnstileToken });
export const requestIdSchema = z.uuid();
export const emailJobKindSchema = z.enum(emailJobKinds);
export const emailCommittedResourceKindSchema = z.enum(emailCommittedResourceKinds);
export const resendConflictResponseSchema = z.object({ name: z.enum(resendConflictNames) });

const emailJobBaseSchema = z
  .object({
    version: z.literal(1),
    jobId: z.uuid(),
    correlationId: requestIdSchema,
    recipient: emailSchema,
    locale: localeSchema,
    idempotencyKey: z.string().min(1).max(256),
  })
  .strict();
const emailActionUrlSchema = z.url({ protocol: /^https?$/ });

export const emailJobSchema = z.discriminatedUnion("kind", [
  emailJobBaseSchema.extend({ kind: z.literal("waitlist.acknowledgment") }).strict(),
  emailJobBaseSchema
    .extend({ kind: z.literal("access.invitation"), actionUrl: emailActionUrlSchema })
    .strict(),
  emailJobBaseSchema
    .extend({ kind: z.literal("auth.email-verification"), actionUrl: emailActionUrlSchema })
    .strict(),
  emailJobBaseSchema
    .extend({ kind: z.literal("auth.password-reset"), actionUrl: emailActionUrlSchema })
    .strict(),
]);
export type EmailJob = z.infer<typeof emailJobSchema>;

export const apiErrorSchema = z.object({ error: z.string() });
export const emailNotQueuedResponseSchema = z
  .object({
    error: z.literal("email_not_queued"),
    committed: z.literal(true),
    resource: z.object({ kind: emailCommittedResourceKindSchema, id: z.string().min(1) }).strict(),
  })
  .strict();
export type EmailNotQueuedResponse = z.infer<typeof emailNotQueuedResponseSchema>;
export const successResponseSchema = z.object({ success: z.literal(true) });
export const serializedDateSchema = z.iso.datetime();
export const nullableSerializedDateSchema = serializedDateSchema.nullable();

export const waitlistInputSchema = z.object({
  email: emailSchema,
  turnstileToken: turnstileTokenSchema,
  locale: localeSchema.optional(),
});
export type WaitlistInput = z.infer<typeof waitlistInputSchema>;

export const waitlistResponseSchema = successResponseSchema.extend({
  message: z.literal("waitlist_joined"),
});
export type WaitlistResponse = z.infer<typeof waitlistResponseSchema>;

export const directInvitationInputSchema = z.object({
  email: emailSchema,
  locale: localeSchema.default("en"),
});
export type DirectInvitationInput = z.infer<typeof directInvitationInputSchema>;

export const invitationInspectionInputSchema = z.object({ token: invitationTokenSchema });
export const invitationInspectionResponseSchema = z.discriminatedUnion("valid", [
  z.object({ valid: z.literal(false) }),
  z.object({
    valid: z.literal(true),
    email: emailSchema,
    role: invitationRoleSchema,
    locale: localeSchema,
    expiresAt: serializedDateSchema,
  }),
]);
export type InvitationInspectionResponse = z.infer<typeof invitationInspectionResponseSchema>;

export const accessUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: emailSchema,
  role: accessRoleSchema,
  accessStatus: accessStatusSchema,
  locale: localeSchema,
});
export const accessSessionResponseSchema = z.object({
  session: z.object({ user: accessUserSchema }).nullable(),
});
export type AccessUser = z.infer<typeof accessUserSchema>;
export type AccessSessionResponse = z.infer<typeof accessSessionResponseSchema>;

export const accessUpdateInputSchema = z.object({ status: accessStatusSchema });
export type AccessUpdateInput = z.infer<typeof accessUpdateInputSchema>;

export const adminWaitlistInputSchema = z.object({
  status: waitlistStatusSchema.optional(),
  search: z.string().max(EMAIL_MAX_LENGTH).optional(),
  page: z.number().int().positive().default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
  sortBy: adminWaitlistSortFieldSchema.default("createdAt"),
  sortDirection: sortDirectionSchema.default("desc"),
});
export type AdminWaitlistInput = z.input<typeof adminWaitlistInputSchema>;
export type AdminWaitlistQuery = z.output<typeof adminWaitlistInputSchema>;

export const adminWaitlistExportInputSchema = adminWaitlistInputSchema.omit({
  page: true,
  pageSize: true,
});
export type AdminWaitlistExportInput = z.input<typeof adminWaitlistExportInputSchema>;

export const adminWaitlistRowSchema = z.object({
  id: z.string(),
  email: emailSchema,
  status: waitlistStatusSchema,
  source: waitlistEntrySourceSchema,
  accessState: adminWaitlistAccessStateSchema,
  locale: localeSchema,
  createdAt: serializedDateSchema,
  updatedAt: serializedDateSchema,
  invitedAt: nullableSerializedDateSchema,
  acceptedAt: nullableSerializedDateSchema,
  rejectedAt: nullableSerializedDateSchema,
  actedByUserId: z.string().nullable(),
  invitation: z
    .object({
      id: z.string(),
      role: invitationRoleSchema,
      expiresAt: serializedDateSchema,
      usedAt: nullableSerializedDateSchema,
      revokedAt: nullableSerializedDateSchema,
      locale: localeSchema,
    })
    .nullable(),
  user: z
    .object({
      id: z.string(),
      name: z.string(),
      email: emailSchema,
      image: z.url({ protocol: /^https:$/ }).nullable(),
      role: accessRoleSchema,
      accessStatus: accessStatusSchema,
      locale: localeSchema,
    })
    .nullable(),
});
export type AdminWaitlistRow = z.infer<typeof adminWaitlistRowSchema>;

export const adminWaitlistResponseSchema = z.object({
  items: z.array(adminWaitlistRowSchema),
  counts: z.partialRecord(waitlistStatusSchema, z.number().int().nonnegative()),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  pageCount: z.number().int().nonnegative(),
});
export type AdminWaitlistResponse = z.infer<typeof adminWaitlistResponseSchema>;

export const invitationSummarySchema = z.object({
  id: z.string(),
  email: emailSchema,
  role: invitationRoleSchema,
  locale: localeSchema,
  expiresAt: serializedDateSchema,
});
export const invitationCreatedResponseSchema = successResponseSchema.extend({
  invitation: invitationSummarySchema,
});

export const turnstileResponseSchema = z.object({ success: z.boolean() });
export const resendEmailResponseSchema = z.object({ id: z.string().min(1) });
