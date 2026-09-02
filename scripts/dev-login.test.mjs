import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { browserCommand, developmentLoginUrl, waitForDevelopmentApi } from "./dev-login.mjs";

describe("development login launcher", () => {
  it("uses the configured API port", () => {
    assert.equal(developmentLoginUrl({}), "http://localhost:8787/__dev/login");
    assert.equal(developmentLoginUrl({ API_PORT: "8791" }), "http://localhost:8791/__dev/login");
  });

  it("uses the platform browser without a shell", () => {
    const loginUrl = "http://localhost:8791/__dev/login";
    assert.deepEqual(browserCommand("darwin", loginUrl), { command: "open", args: [loginUrl] });
    assert.deepEqual(browserCommand("linux", loginUrl), { command: "xdg-open", args: [loginUrl] });
    assert.deepEqual(browserCommand("win32", loginUrl), {
      command: "cmd",
      args: ["/c", "start", "", loginUrl],
    });
  });

  it("accepts a healthy local API", async () => {
    let requestedUrl;
    await waitForDevelopmentApi(async (url) => {
      requestedUrl = url;
      return new Response(null, { status: 200 });
    }, "http://localhost:8791/__dev/login");

    assert.equal(requestedUrl.toString(), "http://localhost:8791/health");
  });
});
