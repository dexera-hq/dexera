import { pathToFileURL } from "node:url";

import { emailJobSchema } from "@dexera/contracts";
import { z } from "zod";

const DEFAULT_API_ROOT = "https://api.cloudflare.com/client/v4";
const PRIMARY_QUEUE = "dexera-email";
const DLQ = "dexera-email-dlq";
const BATCH_SIZE = 50;
const recordSchema = z.record(z.string(), z.unknown());
const stringSchema = z.string();

function isRecord(value) {
  return recordSchema.safeParse(value).success;
}

function decodeMessage(message) {
  if (
    !isRecord(message) ||
    !stringSchema.safeParse(message.id).success ||
    !stringSchema.safeParse(message.ref).success ||
    !stringSchema.safeParse(message.body).success ||
    !Number.isInteger(message.attempts)
  ) {
    return { valid: false, queueMessageId: "unknown" };
  }
  try {
    const contentType = isRecord(message.metadata)
      ? message.metadata["CF-Content-Type"]
      : undefined;
    const encodedBody =
      contentType === "json" ? Buffer.from(message.body, "base64").toString() : message.body;
    const parsed = emailJobSchema.safeParse(JSON.parse(encodedBody));
    if (!parsed.success) return { valid: false, queueMessageId: message.id };
    return {
      valid: true,
      queueMessageId: message.id,
      ref: message.ref,
      attempts: message.attempts,
      job: parsed.data,
    };
  } catch {
    return { valid: false, queueMessageId: message.id };
  }
}

function assertPurgeSucceeded(payload) {
  if (!isRecord(payload.result)) throw new Error("Cloudflare Queue purge response was malformed");
  const { errors, warnings } = payload.result;
  if (errors !== undefined && (!Array.isArray(errors) || errors.length > 0)) {
    throw new Error("Cloudflare Queue purge did not delete the requested message");
  }
  if (warnings !== undefined && (!isRecord(warnings) || Object.keys(warnings).length > 0)) {
    throw new Error("Cloudflare Queue purge did not delete the requested message");
  }
}

export async function runEmailDlq({
  args = process.argv.slice(2),
  environment = process.env,
  fetchImpl = globalThis.fetch,
  output = console.log,
  apiRoot = DEFAULT_API_ROOT,
} = {}) {
  const [command, ...arguments_] = args;
  const jobIdIndex = arguments_.indexOf("--job-id");
  const requestedJobId = jobIdIndex >= 0 ? arguments_[jobIdIndex + 1] : undefined;
  const accountId = environment.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = environment.CLOUDFLARE_QUEUES_TOKEN;

  if (!accountId || !apiToken) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_QUEUES_TOKEN are required");
  }
  if (!["inspect", "replay", "discard"].includes(command ?? "")) {
    throw new Error("Usage: pnpm email:dlq <inspect|replay|discard> [--job-id UUID]");
  }
  if (command !== "inspect" && !requestedJobId) {
    throw new Error(`${command} requires --job-id`);
  }

  const headers = {
    authorization: `Bearer ${apiToken}`,
    "content-type": "application/json",
  };

  async function cloudflare(path, init = {}) {
    const response = await fetchImpl(`${apiRoot}/accounts/${accountId}${path}`, {
      ...init,
      headers,
    });
    if (!response.ok) {
      throw new Error(`Cloudflare API request failed with HTTP ${response.status}`);
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Cloudflare API returned an invalid response");
    }
    if (!isRecord(payload) || payload.success !== true) {
      throw new Error("Cloudflare API returned an invalid response");
    }
    return payload;
  }

  async function queueId(name) {
    const payload = await cloudflare("/queues");
    if (!Array.isArray(payload.result)) throw new Error("Cloudflare Queue list was malformed");
    const queue = payload.result.find(
      (candidate) =>
        isRecord(candidate) &&
        candidate.queue_name === name &&
        stringSchema.safeParse(candidate.queue_id).success,
    );
    if (!queue) throw new Error(`Queue ${name} was not found`);
    return queue.queue_id;
  }

  const dlqId = await queueId(DLQ);
  const peeked = await cloudflare(`/queues/${dlqId}/messages/peek`, {
    method: "POST",
    body: JSON.stringify({ batch_size: BATCH_SIZE }),
  });
  if (!Array.isArray(peeked.result?.messages)) {
    throw new Error("Cloudflare Queue peek response was malformed");
  }
  const messages = peeked.result.messages.map(decodeMessage);

  if (command === "inspect") {
    output(
      JSON.stringify(
        messages.map((message) =>
          message.valid
            ? {
                valid: true,
                queueMessageId: message.queueMessageId,
                version: message.job.version,
                jobId: message.job.jobId,
                correlationId: message.job.correlationId,
                kind: message.job.kind,
                attempts: message.attempts,
              }
            : { valid: false, queueMessageId: message.queueMessageId },
        ),
        null,
        2,
      ),
    );
    return;
  }

  const target = messages.find((message) => message.valid && message.job.jobId === requestedJobId);
  if (!target) throw new Error("The requested validated job was not present in the peeked batch");

  if (command === "replay") {
    const primaryId = await queueId(PRIMARY_QUEUE);
    const published = await cloudflare(`/queues/${primaryId}/messages`, {
      method: "POST",
      body: JSON.stringify({ body: target.job, content_type: "json" }),
    });
    if (!isRecord(published.result)) {
      throw new Error("Cloudflare Queue publication response was malformed");
    }
  }

  const purged = await cloudflare(`/queues/${dlqId}/messages/purge`, {
    method: "POST",
    body: JSON.stringify({ refs: [{ ref: target.ref }] }),
  });
  assertPurgeSucceeded(purged);
  output(JSON.stringify({ action: command, jobId: target.job.jobId, purged: true }));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) await runEmailDlq();
