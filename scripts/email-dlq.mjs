import { emailJobSchema } from "@dexera/contracts";

const API_ROOT = "https://api.cloudflare.com/client/v4";
const PRIMARY_QUEUE = "dexera-email";
const DLQ = "dexera-email-dlq";
const VISIBILITY_TIMEOUT_MS = 30_000;

const [command, ...arguments_] = process.argv.slice(2);
const jobIdIndex = arguments_.indexOf("--job-id");
const requestedJobId = jobIdIndex >= 0 ? arguments_[jobIdIndex + 1] : undefined;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_QUEUES_TOKEN;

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
  const response = await fetch(`${API_ROOT}/accounts/${accountId}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) throw new Error(`Cloudflare API request failed with HTTP ${response.status}`);
  const payload = await response.json();
  if (!payload || typeof payload !== "object" || payload.success !== true) {
    throw new Error("Cloudflare API returned an invalid response");
  }
  return payload;
}

async function queueId(name) {
  const payload = await cloudflare("/queues");
  if (!Array.isArray(payload.result)) throw new Error("Cloudflare Queue list was malformed");
  const queue = payload.result.find(
    (candidate) =>
      candidate &&
      typeof candidate === "object" &&
      candidate.queue_name === name &&
      typeof candidate.queue_id === "string",
  );
  if (!queue) throw new Error(`Queue ${name} was not found`);
  return queue.queue_id;
}

function decodeMessage(message) {
  if (
    !message ||
    typeof message !== "object" ||
    typeof message.id !== "string" ||
    typeof message.lease_id !== "string" ||
    typeof message.body !== "string" ||
    !Number.isInteger(message.attempts)
  ) {
    return { valid: false, queueMessageId: "unknown" };
  }
  try {
    const contentType = message.metadata?.["CF-Content-Type"];
    const encodedBody =
      contentType === "json" ? Buffer.from(message.body, "base64").toString() : message.body;
    const parsed = emailJobSchema.safeParse(JSON.parse(encodedBody));
    if (!parsed.success) return { valid: false, queueMessageId: message.id };
    return {
      valid: true,
      queueMessageId: message.id,
      leaseId: message.lease_id,
      attempts: message.attempts,
      job: parsed.data,
    };
  } catch {
    return { valid: false, queueMessageId: message.id };
  }
}

const dlqId = await queueId(DLQ);
const pulled = await cloudflare(`/queues/${dlqId}/messages/pull`, {
  method: "POST",
  body: JSON.stringify({ batch_size: 50, visibility_timeout_ms: VISIBILITY_TIMEOUT_MS }),
});
if (!Array.isArray(pulled.result?.messages)) {
  throw new Error("Cloudflare Queue pull response was malformed");
}
const messages = pulled.result.messages.map(decodeMessage);

if (command === "inspect") {
  console.log(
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
  process.exit(0);
}

const target = messages.find((message) => message.valid && message.job.jobId === requestedJobId);
if (!target) throw new Error("The requested validated job was not present in the pulled batch");

if (command === "replay") {
  const primaryId = await queueId(PRIMARY_QUEUE);
  await cloudflare(`/queues/${primaryId}/messages`, {
    method: "POST",
    body: JSON.stringify({ body: target.job, content_type: "json" }),
  });
}

await cloudflare(`/queues/${dlqId}/messages/ack`, {
  method: "POST",
  body: JSON.stringify({ acks: [{ lease_id: target.leaseId }], retries: [] }),
});
console.log(JSON.stringify({ action: command, jobId: target.job.jobId, acknowledged: true }));
