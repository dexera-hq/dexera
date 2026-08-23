import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { runEmailDlq } from "./email-dlq.mjs";

const accountId = "account-id";
const dlqId = "dlq-id";
const primaryId = "primary-id";
const jobId = "3765fe11-4819-4de0-a887-9f0e327a62ce";
const job = {
  version: 1,
  jobId,
  correlationId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
  kind: "waitlist.acknowledgment",
  recipient: "member@example.com",
  locale: "en",
  idempotencyKey: "waitlist-entry-id",
};
const peekedMessage = {
  id: "queue-message-id",
  attempts: 4,
  body: Buffer.from(JSON.stringify(job)).toString("base64"),
  metadata: { "CF-Content-Type": "json" },
  ref: "opaque-peek-reference",
};
const environment = {
  CLOUDFLARE_ACCOUNT_ID: accountId,
  CLOUDFLARE_QUEUES_TOKEN: "test-token",
};

function response(result) {
  return Response.json({ success: true, result });
}

function queueList() {
  return response([
    { queue_name: "dexera-email-dlq", queue_id: dlqId },
    { queue_name: "dexera-email", queue_id: primaryId },
  ]);
}

describe("email DLQ operations", () => {
  it("inspects with peek without mutating the queue", async () => {
    const calls = [];
    const output = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/queues")) return queueList();
      if (url.endsWith(`/queues/${dlqId}/messages/peek`)) {
        return response({ messages: [peekedMessage] });
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    await runEmailDlq({
      args: ["inspect"],
      environment,
      fetchImpl,
      output: (value) => output.push(value),
      apiRoot: "https://cloudflare.test",
    });

    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /\/messages\/peek$/u);
    assert.doesNotMatch(calls[1].url, /\/messages\/pull$/u);
    assert.deepEqual(JSON.parse(output[0]), [
      {
        valid: true,
        queueMessageId: "queue-message-id",
        version: 1,
        jobId,
        correlationId: job.correlationId,
        kind: job.kind,
        attempts: 4,
      },
    ]);
  });

  it("publishes a replay before purging exactly the peeked DLQ message", async () => {
    const calls = [];
    const output = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, init });
      if (url.endsWith("/queues")) return queueList();
      if (url.endsWith(`/queues/${dlqId}/messages/peek`)) {
        return response({ messages: [peekedMessage] });
      }
      if (url.endsWith(`/queues/${primaryId}/messages`)) return response({ metadata: {} });
      if (url.endsWith(`/queues/${dlqId}/messages/purge`)) {
        return response({ errors: [], warnings: {} });
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    await runEmailDlq({
      args: ["replay", "--job-id", jobId],
      environment,
      fetchImpl,
      output: (value) => output.push(value),
      apiRoot: "https://cloudflare.test",
    });

    const publication = calls.find((call) => call.url.endsWith(`/queues/${primaryId}/messages`));
    const purge = calls.find((call) => call.url.endsWith(`/queues/${dlqId}/messages/purge`));
    assert.deepEqual(JSON.parse(publication.init.body), { body: job, content_type: "json" });
    assert.deepEqual(JSON.parse(purge.init.body), {
      refs: [{ ref: peekedMessage.ref }],
    });
    assert.deepEqual(JSON.parse(output[0]), { action: "replay", jobId, purged: true });
  });

  it("fails closed when Cloudflare warns that purge did not complete", async () => {
    const output = [];
    const fetchImpl = async (url) => {
      if (url.endsWith("/queues")) return queueList();
      if (url.endsWith(`/queues/${dlqId}/messages/peek`)) {
        return response({ messages: [peekedMessage] });
      }
      if (url.endsWith(`/queues/${dlqId}/messages/purge`)) {
        return response({ errors: [], warnings: { [peekedMessage.ref]: "not purged" } });
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    await assert.rejects(
      runEmailDlq({
        args: ["discard", "--job-id", jobId],
        environment,
        fetchImpl,
        output: (value) => output.push(value),
        apiRoot: "https://cloudflare.test",
      }),
      /purge did not delete/u,
    );
    assert.deepEqual(output, []);
  });
});
