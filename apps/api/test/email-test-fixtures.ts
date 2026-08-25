import { emailJobSchema, type EmailJob } from "@dexera/contracts";
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";

import { consumeEmailBatch, EMAIL_QUEUE_NAME } from "../src/email";

export const correlationId = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";

type QueueTestBody = EmailJob | { version: number; recipient: string };

export function emailJob(input: Partial<EmailJob> = {}): EmailJob {
  return emailJobSchema.parse({
    version: 1,
    jobId: "3765fe11-4819-4de0-a887-9f0e327a62ce",
    correlationId,
    kind: "waitlist.acknowledgment",
    recipient: "member@example.com",
    locale: "en",
    idempotencyKey: "waitlist-entry-id",
    ...input,
  });
}

export async function consumeEmailJob(body: QueueTestBody, attempts = 1) {
  const batch = createMessageBatch(EMAIL_QUEUE_NAME, [
    { id: "queue-message-id", timestamp: new Date(), body, attempts },
  ]);
  const retry = vi.spyOn(batch.messages[0]!, "retry");
  const context = createExecutionContext();
  await consumeEmailBatch(batch, env);
  return {
    ...(await getQueueResult(batch, context)),
    retryOptions: retry.mock.calls.map(([options]) => options),
  };
}
