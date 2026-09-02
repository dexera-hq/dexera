import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { runSmokeSuite } from "./production-smoke.mjs";

const environment = { PRODUCTION_WAITLIST_ENABLED: "true" };

function requestId(init) {
  return new Headers(init.headers).get("x-request-id");
}

function json(payload, init, status = 200) {
  return Response.json(payload, {
    status,
    headers: { "x-request-id": requestId(init) },
  });
}

function browserHeaders(init, includeRequestId = true) {
  const headers = {
    "content-security-policy":
      "default-src 'self'; frame-ancestors 'none'; script-src 'self' https://static.cloudflareinsights.com/beacon.min.js; connect-src 'self' https://api.usedexera.com",
    "content-type": "text/html; charset=utf-8",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  };
  if (includeRequestId) headers["x-request-id"] = requestId(init);
  return headers;
}

function successfulFetch(url, init) {
  if (url.endsWith("/health")) return json({ status: "ok", service: "api" }, init);
  if (url.endsWith("/ready")) {
    return json({ status: "ready", service: "api", dependencies: { d1: "ok" } }, init);
  }
  if (url.endsWith("/access/config")) return json({ waitlistEnabled: true }, init);
  if (url.endsWith("/en") || url.endsWith("/fr")) {
    const locale = url.endsWith("/fr") ? "fr" : "en";
    return new Response(
      `<html lang="${locale}"><head><link rel="canonical" href="https://usedexera.com/${locale}"><link rel="alternate" hreflang="en" href="https://usedexera.com/en"><link rel="alternate" hreflang="fr" href="https://usedexera.com/fr"></head></html>`,
      { headers: browserHeaders(init) },
    );
  }
  if (url.endsWith("/en/sign-in")) {
    return new Response(
      `<div id="root"></div><script type="module" src="/app.js"></script><script defer src='https://static.cloudflareinsights.com/beacon.min.js'></script>`,
      { headers: browserHeaders(init, false) },
    );
  }
  throw new Error("Unexpected smoke request");
}

describe("production smoke checks", () => {
  it("validates Worker and Pages production behavior", async () => {
    await runSmokeSuite("worker", {
      environment,
      fetchImpl: successfulFetch,
      attempts: 1,
      output() {},
    });
    await runSmokeSuite("pages", {
      environment,
      fetchImpl: successfulFetch,
      attempts: 1,
      output() {},
    });
  });

  it("retries malformed successful JSON and emits no response body", async () => {
    const secret = "customer@example.com private-response-token";
    let calls = 0;
    await assert.rejects(
      runSmokeSuite("worker", {
        environment,
        fetchImpl(_url, init) {
          calls += 1;
          return json({ status: secret, service: "api" }, init);
        },
        attempts: 2,
        retryDelayMs: 0,
        sleep: async () => undefined,
        output() {},
      }),
      (error) => {
        assert.match(error.message, /check=worker\.health status=200/u);
        assert.doesNotMatch(error.message, new RegExp(secret, "u"));
        return true;
      },
    );
    assert.equal(calls, 2);
  });

  it("rejects incorrect locale behavior and request-ID propagation", async () => {
    await assert.rejects(
      runSmokeSuite("pages", {
        environment,
        fetchImpl(url, init) {
          if (url.endsWith("/access/config")) return json({ waitlistEnabled: true }, init);
          return new Response('<html lang="es"></html>', { headers: browserHeaders(init) });
        },
        attempts: 1,
        output() {},
      }),
      /check=pages\.locale-en/u,
    );
  });

  it("requires the managed beacon URL in a script source attribute", async () => {
    await assert.rejects(
      runSmokeSuite("pages", {
        environment,
        fetchImpl(url, init) {
          if (!url.endsWith("/en/sign-in")) return successfulFetch(url, init);
          return new Response(
            `<div id="root"></div><script type="module" src="/app.js"></script><script data-src='https://static.cloudflareinsights.com/beacon.min.js'></script>`,
            { headers: browserHeaders(init, false) },
          );
        },
        attempts: 1,
        output() {},
      }),
      /check=pages\.static-shell/u,
    );
  });

  it("validates disabled-waitlist redirects", async () => {
    await runSmokeSuite("pages", {
      environment: { PRODUCTION_WAITLIST_ENABLED: "false" },
      attempts: 1,
      output() {},
      fetchImpl(url, init) {
        if (url.endsWith("/access/config")) return json({ waitlistEnabled: false }, init);
        if (url.endsWith("/en") || url.endsWith("/fr")) {
          const locale = url.endsWith("/fr") ? "fr" : "en";
          return new Response(null, {
            status: 302,
            headers: {
              ...browserHeaders(init),
              location: `https://usedexera.com/${locale}/sign-in`,
            },
          });
        }
        return successfulFetch(url, init);
      },
    });
  });
});
