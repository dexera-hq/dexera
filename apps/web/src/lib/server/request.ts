const MAX_BODY_BYTES = 2048;

/**
 * Rejects cross-site state changes. Browsers always send Origin on POST and DELETE; it must
 * name the host the browser connected to (the Host header, not Next's internal request URL).
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Cloudflare sets this header; clients cannot override it. Absent in local development. */
export function clientAddress(request: Request): string | undefined {
  const value = request.headers.get("cf-connecting-ip")?.trim();
  return value && value.length <= 64 ? value : undefined;
}

/** Parses a small JSON object body, or returns undefined for anything else. */
export async function jsonObject(request: Request): Promise<Record<string, unknown> | undefined> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return undefined;
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return undefined;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
