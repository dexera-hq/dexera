const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile({
  secret,
  token,
  remoteIp,
}: {
  secret: string;
  token: string | undefined;
  remoteIp: string | undefined;
}) {
  if (!secret || !token) return false;
  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        secret,
        response: token,
        remoteip: remoteIp,
        idempotency_key: crypto.randomUUID(),
      }),
    });
    if (!response.ok) return false;
    const result = await response.json<{ success?: boolean }>();
    return result.success === true;
  } catch {
    return false;
  }
}
