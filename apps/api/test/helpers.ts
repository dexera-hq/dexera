import { exports } from "cloudflare:workers";
import { vi } from "vitest";

const fetchSpy = vi.spyOn(globalThis, "fetch");

type GoogleProfile = {
  email: string;
  email_verified: boolean;
  name: string;
  picture?: string;
  sub: string;
};

function base64Url(value: unknown) {
  return btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");
}

function googleIdToken(profile: GoogleProfile) {
  return `${base64Url({ alg: "none", typ: "JWT" })}.${base64Url(profile)}.`;
}

export function mockExternalServices({
  googleProfile,
  turnstileSuccess = true,
}: { googleProfile?: GoogleProfile; turnstileSuccess?: boolean } = {}) {
  fetchSpy.mockReset();
  fetchSpy.mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://challenges.cloudflare.com/turnstile/")) {
      return Response.json({ success: turnstileSuccess });
    }
    if (url.startsWith("https://api.resend.com/")) {
      return Response.json({ id: "email_test" });
    }
    if (url.startsWith("https://oauth2.googleapis.com/token") && googleProfile) {
      return Response.json({
        access_token: "google-access-token",
        expires_in: 3600,
        id_token: googleIdToken(googleProfile),
        scope: "openid email profile",
        token_type: "Bearer",
      });
    }
    throw new Error(`Unexpected external request: ${url}`);
  });
}

export function workerFetch(path: string, init?: RequestInit) {
  return exports.default.fetch(`http://example.com${path}`, init);
}
