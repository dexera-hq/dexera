import { emailJobSchema, type EmailJob, type EmailJobKind } from "@dexera/contracts";
import type { Locale } from "@dexera/localization";

import type { EmailBindings } from "./email-config";
import { logEmailEvent, ProviderError } from "./observability";

export class EmailQueuePublicationError extends ProviderError {
  readonly jobId: string;
  readonly kind: EmailJobKind;

  constructor(job: EmailJob) {
    super("cloudflare-queues", "QueuePublicationError");
    this.jobId = job.jobId;
    this.kind = job.kind;
  }
}

function createJob(
  correlationId: string,
  input:
    | {
        kind: "waitlist.acknowledgment";
        recipient: string;
        locale: Locale;
        idempotencyKey: string;
      }
    | {
        kind: Exclude<EmailJobKind, "waitlist.acknowledgment">;
        recipient: string;
        locale: Locale;
        idempotencyKey: string;
        actionUrl: string;
      },
) {
  return emailJobSchema.parse({
    version: 1,
    jobId: crypto.randomUUID(),
    correlationId,
    ...input,
  });
}

async function publishEmailJob(bindings: EmailBindings, job: EmailJob) {
  try {
    await bindings.EMAIL_QUEUE.send(job, { contentType: "json" });
    logEmailEvent({
      event: "email.queued",
      requestId: job.correlationId,
      jobId: job.jobId,
      kind: job.kind,
      provider: "cloudflare-queues",
    });
    return job;
  } catch {
    const error = new EmailQueuePublicationError(job);
    logEmailEvent({
      event: "email.failed",
      requestId: job.correlationId,
      jobId: job.jobId,
      kind: job.kind,
      provider: error.provider,
      error,
    });
    throw error;
  }
}

export function waitlistAcknowledgment(
  bindings: EmailBindings,
  email: string,
  entryId: string,
  locale: Locale,
  correlationId: string,
) {
  return publishEmailJob(
    bindings,
    createJob(correlationId, {
      kind: "waitlist.acknowledgment",
      recipient: email,
      locale,
      idempotencyKey: `waitlist-${entryId}`,
    }),
  );
}

export function accessInvitationEmail(
  bindings: EmailBindings,
  email: string,
  token: string,
  invitationId: string,
  locale: Locale,
  correlationId: string,
) {
  return publishEmailJob(
    bindings,
    createJob(correlationId, {
      kind: "access.invitation",
      recipient: email,
      locale,
      actionUrl: `${bindings.WEB_ORIGIN}/${locale}/register?invite=${encodeURIComponent(token)}`,
      idempotencyKey: `invitation-${invitationId}`,
    }),
  );
}

export function verificationEmail(
  bindings: EmailBindings,
  email: string,
  actionUrl: string,
  token: string,
  locale: Locale,
  correlationId: string,
) {
  return publishEmailJob(
    bindings,
    createJob(correlationId, {
      kind: "auth.email-verification",
      recipient: email,
      locale,
      actionUrl,
      idempotencyKey: `verify-${token}`,
    }),
  );
}

export function passwordResetEmail(
  bindings: EmailBindings,
  email: string,
  actionUrl: string,
  token: string,
  locale: Locale,
  correlationId: string,
) {
  return publishEmailJob(
    bindings,
    createJob(correlationId, {
      kind: "auth.password-reset",
      recipient: email,
      locale,
      actionUrl,
      idempotencyKey: `password-reset-${token}`,
    }),
  );
}
