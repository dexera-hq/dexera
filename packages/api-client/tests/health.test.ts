import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { getHealth, parseHealthResponse } from "../src/index";

test("rejects malformed and incompatible boundary data", () => {
  for (const value of [
    null,
    {},
    { status: "ok" },
    { status: "down", service: "dexera-api" },
    { status: "ok", service: "other" },
  ]) {
    assert.throws(() => parseHealthResponse(value), /invalid health response/);
  }
  assert.deepEqual(parseHealthResponse({ status: "ok", service: "dexera-api" }), {
    status: "ok",
    service: "dexera-api",
  });
});

test("client validates HTTP status and response against the generated schema", async () => {
  let status = 200;
  let body: unknown = { status: "ok", service: "dexera-api" };
  const server = createServer((request, response) => {
    assert.equal(request.url, "/healthz");
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    const options = { baseUrl: `http://127.0.0.1:${address.port}` };
    assert.equal((await getHealth(options)).status, "ok");
    body = { status: "ok" };
    await assert.rejects(getHealth(options), /invalid health response/);
    status = 503;
    await assert.rejects(getHealth(options), /failed \(503\)/);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
