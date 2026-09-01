import { z } from "zod";

import api from "../../apps/api/src/index.ts";
import { E2E_TEST_TOKEN } from "./constants.ts";

const controlPath = "/__e2e/d1";
const controlRequestSchema = z.object({
  statements: z.array(z.string().min(1).max(10_000)).min(1).max(20),
});

async function fetch(request, env, context) {
  if (new URL(request.url).pathname !== controlPath) {
    return api.fetch(request, env, context);
  }

  if (
    request.method !== "POST" ||
    env.E2E_TEST_TOKEN !== E2E_TEST_TOKEN ||
    request.headers.get("x-e2e-test-token") !== E2E_TEST_TOKEN
  ) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  const controlRequest = controlRequestSchema.safeParse(payload);
  if (!controlRequest.success) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }

  const batches = await env.DB.batch(
    controlRequest.data.statements.map((statement) => env.DB.prepare(statement)),
  );
  return Response.json({
    results: batches.map((batch) => batch.results ?? []),
    success: true,
  });
}

export default { fetch, queue: api.queue };
