import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  API_ORIGIN_PLACEHOLDER,
  browserSecurityHeaders,
  contentSecurityPolicy,
  normalizeApiOrigin,
  staticHeadersFile,
  withBrowserSecurityHeaders,
} from "../security-headers";
import { onRequest as robots } from "./robots.txt";
import { onRequest as sitemap } from "./sitemap.xml";

const API_ORIGIN = "https://api.usedexera.com";
const securityHeaders = browserSecurityHeaders(API_ORIGIN);

describe("Pages browser security headers", () => {
  it("keeps the static template synchronized with the shared policy", async () => {
    const path = resolve(process.cwd(), "public/_headers");
    await expect(readFile(path, "utf8")).resolves.toBe(staticHeadersFile(API_ORIGIN_PLACEHOLDER));
  });

  it("uses an enforced least-privilege CSP with the exact API and Turnstile origins", () => {
    const policy = contentSecurityPolicy(API_ORIGIN);

    expect(policy).toContain(`connect-src 'self' ${API_ORIGIN} https://challenges.cloudflare.com`);
    expect(policy).toContain(
      "script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com/beacon.min.js",
    );
    expect(policy).not.toContain("cloudflareinsights.com/cdn-cgi/rum");
    expect(policy).toContain("frame-src https://challenges.cloudflare.com");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("style-src-attr 'unsafe-inline'");
    expect(policy).not.toContain("Content-Security-Policy-Report-Only");
    expect(policy).not.toContain("*");
  });

  it.each([
    "https://api.usedexera.com/path",
    "https://user:password@api.usedexera.com",
    "http://api.usedexera.com",
    "not-a-url",
  ])("rejects an invalid API origin: %s", (origin) => {
    expect(() => normalizeApiOrigin(origin)).toThrow();
  });

  it("allows exact HTTPS and explicit loopback origins", () => {
    expect(normalizeApiOrigin(API_ORIGIN)).toBe(API_ORIGIN);
    expect(normalizeApiOrigin("http://localhost:8787")).toBe("http://localhost:8787");
    expect(normalizeApiOrigin("http://127.0.0.1:8788")).toBe("http://127.0.0.1:8788");
  });

  it("preserves redirect metadata, cookies, and body while replacing security headers", async () => {
    const original = new Response("redirecting", {
      headers: {
        location: "https://usedexera.com/en/sign-in",
        "set-cookie": "session=test; HttpOnly",
        "x-frame-options": "SAMEORIGIN",
      },
      status: 302,
      statusText: "Found",
    });
    const response = withBrowserSecurityHeaders(original, API_ORIGIN);

    expect(response.status).toBe(302);
    expect(response.statusText).toBe("Found");
    expect(response.headers.get("location")).toBe("https://usedexera.com/en/sign-in");
    expect(response.headers.get("set-cookie")).toContain("session=test");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    await expect(response.text()).resolves.toBe("redirecting");
  });

  it.each([
    ["robots", robots, "text/plain"],
    ["sitemap", sitemap, "application/xml"],
  ] as const)("adds headers to the %s Function response", async (_name, handler, contentType) => {
    const response = handler({
      env: { API_ORIGIN } as never,
      request: new Request("https://usedexera.com/robots.txt"),
    });

    expect(response.headers.get("content-type")).toContain(contentType);
    for (const [name, value] of Object.entries(securityHeaders)) {
      expect(response.headers.get(name)).toBe(value);
    }
  });
});
