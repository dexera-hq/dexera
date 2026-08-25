import type { EmailJob } from "@dexera/contracts";

export type EmailDeliveryBindings = {
  RESEND_API_KEY: string;
  RESEND_API_URL?: string;
  RESEND_FROM: string;
  WEB_ORIGIN: string;
};

export type EmailBindings = EmailDeliveryBindings & {
  EMAIL_QUEUE: Pick<Queue<EmailJob>, "send">;
};

export const EMAIL_QUEUE_NAME = "dexera-email";
export const EMAIL_DLQ_NAME = "dexera-email-dlq";
export const EMAIL_MAX_RETRIES = 3;
