import assert from "node:assert/strict";
import test from "node:test";
import {
  type ApiTransport,
  ApiUnavailableError,
  changePassword,
  changeUsername,
  deleteAvatar,
  getAvatar,
  getPasswordStatus,
  isAvatarUpload,
  isPasswordChangeRequest,
  isUsernameChange,
  requestPasswordCode,
  uploadAvatar,
} from "../src/index";

const TOKEN = "t".repeat(43);
const AVATAR = "1b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d";

function respond(status: number, body: unknown, seen: Request[] = []): ApiTransport {
  return {
    baseUrl: "https://api.internal",
    fetch: async (request) => {
      seen.push(request);
      return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    },
  };
}

test("pictures upload as base64 with the session and are removed with a 204", async () => {
  assert.ok(isAvatarUpload({ image: "iVBORw0KGgo=" }));
  assert.equal(isAvatarUpload({ image: "" }), false);
  assert.equal(isAvatarUpload({ image: "x".repeat(87_385) }), false);

  const seen: Request[] = [];
  const saved = await uploadAvatar(respond(200, { avatar: AVATAR }, seen), TOKEN, {
    image: "iVBORw0KGgo=",
  });
  assert.deepEqual(saved, { ok: true, status: 200, data: { avatar: AVATAR } });
  assert.equal(seen[0]?.method, "PUT");
  assert.equal(seen[0]?.url, "https://api.internal/v1/account/avatar");
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);

  const removed = await deleteAvatar(respond(204, undefined, seen), TOKEN);
  assert.deepEqual(removed, { ok: true, status: 204, data: undefined });
  assert.equal(seen[1]?.method, "DELETE");

  const down = await uploadAvatar(
    respond(503, {
      error: { code: "unavailable", message: "Pictures are unavailable right now." },
    }),
    TOKEN,
    { image: "iVBORw0KGgo=" },
  );
  assert.equal(!down.ok && down.status, 503);
});

test("pictures arrive as bytes of a known image type, or not at all", async () => {
  const seen: Request[] = [];
  const image = (type: string) => ({
    baseUrl: "https://api.internal",
    fetch: async (request: Request) => {
      seen.push(request);
      return new Response(new Uint8Array([0x89, 0x50]), {
        status: 200,
        headers: { "content-type": type, "cache-control": "private, immutable", "x-other": "1" },
      });
    },
  });
  const result = await getAvatar(image("image/png"), TOKEN, AVATAR);
  assert.ok(result.ok);
  assert.equal(seen[0]?.url, `https://api.internal/v1/avatars/${AVATAR}`);
  assert.equal(result.data.type, "image/png");
  assert.equal(result.data.bytes.byteLength, 2);
  assert.equal(result.data.headers.get("cache-control"), "private, immutable");
  assert.equal(result.data.headers.get("x-other"), null);
  await assert.rejects(getAvatar(image("image/svg+xml"), TOKEN, AVATAR), ApiUnavailableError);

  const gone = await getAvatar(
    respond(404, {
      error: { code: "unknown_avatar", message: "That picture is no longer available." },
    }),
    TOKEN,
    AVATAR,
  );
  assert.equal(!gone.ok && gone.error.code, "unknown_avatar");
});

test("usernames change for the session's own account", async () => {
  const account = { role: "member", email: "leo@example.com", username: "leo_new" };
  const seen: Request[] = [];
  const renamed = await changeUsername(respond(200, account, seen), TOKEN, { username: "leo_new" });
  assert.deepEqual(renamed, { ok: true, status: 200, data: account });
  assert.equal(seen[0]?.url, "https://api.internal/v1/account/username");
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);
});

test("a username change takes a name and nothing else", () => {
  assert.equal(isUsernameChange({ username: "leo_new" }), true);
  assert.equal(isUsernameChange({ username: "leo_new", account: "other" }), false);
});

test("a password is set with a proof, and the session that replaces every other comes back", async () => {
  assert.ok(
    isPasswordChangeRequest({
      proof: { method: "email_code", code: "123456" },
      new_password: "correct horse battery",
    }),
  );
  assert.ok(
    isPasswordChangeRequest({
      proof: { method: "current_password", password: "old one" },
      new_password: "correct horse battery",
    }),
  );
  for (const invalid of [
    { proof: { method: "email_code", code: "12345" }, new_password: "correct horse battery" },
    { proof: { method: "email_code", code: "123456" }, new_password: "short" },
    { proof: { method: "none" }, new_password: "correct horse battery" },
    { new_password: "correct horse battery" },
  ]) {
    assert.equal(isPasswordChangeRequest(invalid), false, JSON.stringify(invalid));
  }

  const seen: Request[] = [];
  const status = await getPasswordStatus(respond(200, { set: false }, seen), TOKEN);
  assert.deepEqual(status, { ok: true, status: 200, data: { set: false } });
  assert.equal(seen[0]?.url, "https://api.internal/v1/account/password");
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);

  const sent = await requestPasswordCode(
    respond(202, { expires_in_seconds: 600, resend_after_seconds: 30 }, seen),
    TOKEN,
  );
  assert.equal(sent.ok && sent.data.resend_after_seconds, 30);
  assert.equal(seen[1]?.method, "POST");
  assert.equal(seen[1]?.url, "https://api.internal/v1/account/password/email-code");

  const session = {
    token: "s".repeat(43),
    expires_at_ms: 1_800_000_000_000,
    account: { email: "maya@example.com", username: "maya", role: "member" },
    account_created: false,
  };
  const changed = await changePassword(respond(200, session, seen), TOKEN, {
    proof: { method: "email_code", code: "123456" },
    new_password: "correct horse battery",
  });
  assert.deepEqual(changed, { ok: true, status: 200, data: session });
  assert.equal(seen[2]?.method, "PUT");

  const refused = await changePassword(
    respond(403, {
      error: {
        code: "email_code_required",
        message: "Confirm it's you with a code sent to your email.",
      },
    }),
    TOKEN,
    { proof: { method: "current_password", password: "anything" }, new_password: "a new one!" },
  );
  assert.equal(!refused.ok && refused.error.code, "email_code_required");
});
