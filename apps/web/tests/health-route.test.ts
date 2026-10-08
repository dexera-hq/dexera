import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { type TestContext, test } from "node:test";
import { GET } from "../src/app/api/health/route";

function configureOrigin(context: TestContext, origin: string | undefined) {
  const previous = process.env.DEXERA_API_ORIGIN;
  if (origin === undefined) delete process.env.DEXERA_API_ORIGIN;
  else process.env.DEXERA_API_ORIGIN = origin;
  context.after(() => {
    if (previous === undefined) delete process.env.DEXERA_API_ORIGIN;
    else process.env.DEXERA_API_ORIGIN = previous;
  });
}

async function closeServer(server: Server) {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function upstream(context: TestContext, payload: unknown) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(payload));
  });
  context.after(() => closeServer(server));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  configureOrigin(context, `http://127.0.0.1:${address.port}`);
  return { server, requests };
}

async function assertUnavailable(response: Response) {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { status: "unavailable" });
}

test("health route returns the validated readiness response without caching", async (context) => {
  const payload = { status: "ok", service: "dexera-api" };
  const { requests } = await upstream(context, payload);

  const response = await GET();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), payload);
  assert.deepEqual(requests, ["GET /readyz"]);
});

test("health route converts a malformed upstream 200 into a sanitized 503", async (context) => {
  await upstream(context, { status: "ok", detail: "upstream diagnostic text" });

  await assertUnavailable(await GET());
});

test("health route converts an unavailable upstream connection into a sanitized 503", async (context) => {
  const { server } = await upstream(context, { status: "ok", service: "dexera-api" });
  await closeServer(server);

  await assertUnavailable(await GET());
});

test("health route returns a sanitized 503 when the API origin is missing", async (context) => {
  configureOrigin(context, undefined);

  await assertUnavailable(await GET());
});
