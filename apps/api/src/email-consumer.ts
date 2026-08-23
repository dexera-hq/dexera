import {
  emailJobSchema,
  resendConflictResponseSchema,
  resendEmailResponseSchema,
} from "@dexera/contracts";

import { EMAIL_MAX_RETRIES, type EmailBindings, type EmailDeliveryBindings } from "./email-config";
import { renderEmail, renderResendPayload, type EmailMessage } from "./email-rendering";
import { logEmailEvent, ProviderError } from "./observability";

const DEFAULT_RESEND_API_URL = "https://api.resend.com";
const RETRY_DELAYS_SECONDS = [60, 300, 900, 900] as const;

class EmailDeliveryError extends ProviderError {
  readonly retryable: boolean;

  constructor(errorClass: string, retryable: boolean) {
    super("resend", errorClass);
    this.retryable = retryable;
  }
}

export async function sendEmail(bindings: EmailDeliveryBindings, message: EmailMessage) {
  if (!bindings.RESEND_API_KEY || !bindings.RESEND_FROM) {
    throw new EmailDeliveryError("ConfigurationError", false);
  }

  let endpoint: URL;
  try {
    const resendApiUrl = bindings.RESEND_API_URL?.trim() || DEFAULT_RESEND_API_URL;
    endpoint = new URL("emails", `${resendApiUrl.replace(/\/+$/u, "")}/`);
  } catch {
    throw new EmailDeliveryError("ConfigurationError", false);
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bindings.RESEND_API_KEY}`,
        "content-type": "application/json",
        "idempotency-key": message.idempotencyKey,
      },
      body: JSON.stringify(renderResendPayload(message, bindings.RESEND_FROM)),
    });
  } catch {
    throw new EmailDeliveryError("NetworkError", true);
  }

  if (!response.ok) {
    let retryableConflict = true;
    if (response.status === 409) {
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      const conflict = resendConflictResponseSchema.safeParse(payload);
      retryableConflict =
        !conflict.success || conflict.data.name === "concurrent_idempotent_requests";
    }
    const retryable =
      response.status === 408 ||
      (response.status === 409 && retryableConflict) ||
      response.status === 429 ||
      response.status >= 500;
    throw new EmailDeliveryError(
      retryable ? "RetryableProviderResponseError" : "PermanentProviderResponseError",
      retryable,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new EmailDeliveryError("ResponseValidationError", true);
  }
  if (!resendEmailResponseSchema.safeParse(payload).success) {
    throw new EmailDeliveryError("ResponseValidationError", true);
  }
}

function retryDelay(attempts: number) {
  return RETRY_DELAYS_SECONDS[Math.min(Math.max(attempts - 1, 0), RETRY_DELAYS_SECONDS.length - 1)];
}

export async function consumeEmailBatch(batch: MessageBatch<unknown>, bindings: EmailBindings) {
  for (const message of batch.messages) {
    const parsed = emailJobSchema.safeParse(message.body);
    if (!parsed.success) {
      logEmailEvent({
        event: "email.rejected",
        requestId: crypto.randomUUID(),
        jobId: message.id,
        attempt: message.attempts,
        provider: "cloudflare-queues",
        errorClass: "EnvelopeValidationError",
      });
      message.ack();
      continue;
    }

    const job = parsed.data;
    try {
      await sendEmail(bindings, renderEmail(job));
      message.ack();
      logEmailEvent({
        event: "email.delivered",
        requestId: job.correlationId,
        jobId: job.jobId,
        kind: job.kind,
        attempt: message.attempts,
        provider: "resend",
      });
    } catch (error) {
      const deliveryError =
        error instanceof EmailDeliveryError
          ? error
          : new EmailDeliveryError("UnknownDeliveryError", true);
      if (deliveryError.retryable) {
        logEmailEvent({
          event: message.attempts > EMAIL_MAX_RETRIES ? "email.exhausted" : "email.retrying",
          requestId: job.correlationId,
          jobId: job.jobId,
          kind: job.kind,
          attempt: message.attempts,
          provider: deliveryError.provider,
          error: deliveryError,
        });
        message.retry({ delaySeconds: retryDelay(message.attempts)! });
      } else {
        logEmailEvent({
          event: "email.failed",
          requestId: job.correlationId,
          jobId: job.jobId,
          kind: job.kind,
          attempt: message.attempts,
          provider: deliveryError.provider,
          error: deliveryError,
        });
        message.ack();
      }
    }
  }
}
