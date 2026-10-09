import assert from "node:assert/strict";
import test from "node:test";
import { createLogFormatter } from "../../scripts/log-format.mjs";

const format = createLogFormatter({ now: () => new Date(2026, 9, 9, 14, 3, 7) });
const apiEvent = (fields, level = "INFO") =>
  JSON.stringify({
    level,
    fields,
    span: {
      method: "POST",
      request_id: "3f38",
      route: "/v1/auth/email-codes",
      name: "http_request",
    },
  });

test("API requests render as one line with status and duration", () => {
  assert.equal(
    format("api", apiEvent({ message: "request_completed", status: 202, duration_us: 5000 })),
    "14:03:07 api  POST   /v1/auth/email-codes 202 5ms",
  );
  assert.equal(
    format("api", apiEvent({ message: "request_completed", status: 200, duration_us: 0 })),
    "14:03:07 api  POST   /v1/auth/email-codes 200 <1ms",
  );
  const probe = (status) =>
    JSON.stringify({
      level: "INFO",
      fields: { message: "request_completed", status, duration_us: 0 },
      span: { method: "GET", route: "/readyz" },
    });
  assert.equal(format("api", probe(200)), undefined);
  assert.equal(format("api", probe(503)), "14:03:07 api  GET    /readyz 503 <1ms");
  // Wrangler's own request line repeats it.
  assert.equal(
    format("api", "[wrangler:info] POST /v1/auth/email-codes 202 Accepted (7ms)"),
    undefined,
  );
});

test("local sign-in codes stand out", () => {
  assert.equal(
    format(
      "api",
      apiEvent({ message: "local_sign_in_code", to: "me@example.com", code: "071772" }),
    ),
    "14:03:07 api  Sign-in code for me@example.com: 071772",
  );
});

test("other events show their level, fields and route", () => {
  assert.equal(
    format("api", apiEvent({ message: "session_created", account_created: true })),
    "14:03:07 api  session_created account_created=true · POST /v1/auth/email-codes",
  );
  assert.equal(
    format(
      "api",
      JSON.stringify({
        level: "ERROR",
        fields: { message: "api_unconfigured", reason: "AUTH_SECRET is missing" },
      }),
    ),
    '14:03:07 api  ERROR api_unconfigured reason="AUTH_SECRET is missing"',
  );
  assert.equal(
    format("web", '{"event":"market_catalog_unavailable","status":503}'),
    "14:03:07 web  WARN market_catalog_unavailable status=503",
  );
});

test("Next requests drop the timing breakdown", () => {
  assert.equal(
    format("web", " GET /dashboard/terminal 200 in 516ms (next.js: 446ms, application-code: 70ms)"),
    "14:03:07 web  GET    /dashboard/terminal 200 516ms",
  );
});

test("startup chatter is hidden and build results are kept", () => {
  for (const line of [
    " ⛅️ wrangler 4.148.0 (update available 4.149.0)",
    "[custom build]    Compiling serde v1.0.229",
    "[custom build] ",
    'env.AUTH_SECRET ("(hidden)")                              Environment Variable      local',
    "\u001b[33m▲ \u001b[43;33m[\u001b[43;30mWARNING\u001b[43;33m]\u001b[0m \u001b[1mScheduled Workers are not automatically triggered during local development.\u001b[0m",
    "[wrangler:info] Ready on http://127.0.0.1:42516",
    "- Local:         http://127.0.0.1:42517",
    "✓ Ready in 206ms",
    "\u001b[?25h",
  ]) {
    assert.equal(
      format(line.includes("Local:") || line.includes("206ms") ? "web" : "api", line),
      undefined,
      line,
    );
  }
  assert.equal(
    format("api", "[custom build]     Finished `release` profile [optimized] target(s) in 18.21s"),
    "14:03:07 api  Worker built in 18.21s",
  );
  assert.equal(
    format("api", "[custom build]   --> apps/api/src/lib.rs:12:5"),
    "14:03:07 api    --> apps/api/src/lib.rs:12:5",
  );
});

test("logged values cannot drive the terminal", () => {
  const line = format(
    "api",
    apiEvent({ message: "local_sign_in_code", to: "a\u001b[2J@example.com", code: "1\u0007" }),
  );
  assert.equal(line, "14:03:07 api  Sign-in code for a@example.com: 1");
});

test("styles apply through the injected formatter", () => {
  const styled = createLogFormatter({
    style: (format, text) => `<${[format].flat().join("+")}>${text}</>`,
    now: () => new Date(2026, 9, 9, 14, 3, 7),
  });
  assert.equal(
    styled("api", apiEvent({ message: "request_completed", status: 503, duration_us: 2000 })),
    "<dim>14:03:07</> <cyan>api</>  POST   /v1/auth/email-codes <red>503</> <dim>2ms</>",
  );
});
