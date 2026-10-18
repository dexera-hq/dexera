import assert from "node:assert/strict";
import test from "node:test";
import {
  type ApiTransport,
  ApiUnavailableError,
  deleteAvatar,
  getAvatar,
  isAvatarUpload,
  isPasswordUpdate,
  isUsernameUpdate,
  updatePassword,
  updateUsername,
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

test("account updates validate bodies and forward sessions and client hints", async () => {
  assert.ok(isUsernameUpdate({ username: "new_name" }));
  assert.equal(isUsernameUpdate({ username: "new_name", account_id: "another" }), false);
  assert.ok(isPasswordUpdate({ current_password: "old password", new_password: "new password" }));
  const seen: Request[] = [];
  const account = { email: "person@example.com", username: "new_name" };
  const renamed = await updateUsername(respond(200, account, seen), TOKEN, {
    username: "new_name",
  });
  assert.ok(renamed.ok);
  assert.equal(seen[0]?.url, "https://api.internal/v1/account/username");
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);
  const changed = await updatePassword(
    respond(
      200,
      { token: TOKEN, expires_at_ms: 1_900_000_000_000, account_created: false, account },
      seen,
    ),
    TOKEN,
    { current_password: "old password", new_password: "new password", client: "127.0.0.1" },
  );
  assert.ok(changed.ok);
  assert.equal(seen[1]?.url, "https://api.internal/v1/account/password");
  assert.equal(seen[1]?.headers.get("x-dexera-client"), "127.0.0.1");
  assert.deepEqual(await seen[1]?.json(), {
    current_password: "old password",
    new_password: "new password",
  });
  const refused = await updatePassword(
    respond(403, {
      error: { code: "current_password_incorrect", message: "Check your current password." },
    }),
    TOKEN,
    { current_password: "incorrect password", new_password: "new password" },
  );
  assert.equal(!refused.ok && refused.status, 403);
});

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
