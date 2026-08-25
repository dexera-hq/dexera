import { createServer } from "node:http";

import { z } from "zod";

const hostname = "127.0.0.1";
const port = Number(process.env.E2E_PROVIDER_PORT ?? 8790);

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("E2E_PROVIDER_PORT must be an integer between 1 and 65535");
}

let failureStatuses = [];
let requestCount = 0;
const idempotentResponses = new Map();

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function requestBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
}

const server = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    json(response, 200, { status: "ok" });
    return;
  }

  if (request.method === "GET" && request.url === "/__test/stats") {
    json(response, 200, { requestCount, uniqueDeliveries: idempotentResponses.size });
    return;
  }

  if (request.method === "POST" && request.url === "/__test/reset") {
    await requestBody(request);
    failureStatuses = [];
    requestCount = 0;
    idempotentResponses.clear();
    json(response, 200, { reset: true });
    return;
  }

  if (request.method === "POST" && request.url === "/__test/failures") {
    let payload;
    try {
      payload = JSON.parse(await requestBody(request));
    } catch {
      json(response, 400, { error: "invalid_test_configuration" });
      return;
    }
    if (
      !Array.isArray(payload?.statuses) ||
      !payload.statuses.every(
        (status) => Number.isInteger(status) && status >= 400 && status <= 599,
      )
    ) {
      json(response, 400, { error: "invalid_test_configuration" });
      return;
    }
    failureStatuses = [...payload.statuses];
    json(response, 200, { configured: failureStatuses.length });
    return;
  }

  if (request.method === "POST" && request.url === "/emails") {
    const body = await requestBody(request);
    const idempotencyKey = request.headers["idempotency-key"];
    requestCount += 1;
    if (!z.string().min(1).safeParse(idempotencyKey).success) {
      json(response, 400, { name: "invalid_idempotency_key" });
      return;
    }

    const failureStatus = failureStatuses.shift();
    if (failureStatus) {
      json(response, failureStatus, { name: "stub_failure" });
      return;
    }

    const existing = idempotentResponses.get(idempotencyKey);
    if (existing && existing.body !== body) {
      json(response, 409, { name: "invalid_idempotent_request" });
      return;
    }
    const id = existing?.id ?? `email_e2e_${idempotentResponses.size + 1}`;
    idempotentResponses.set(idempotencyKey, { body, id });
    json(response, 200, { id });
    return;
  }

  await requestBody(request);
  json(response, 404, { error: "unexpected_provider_request" });
});

server.listen(port, hostname);

function close() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", close);
process.on("SIGTERM", close);
