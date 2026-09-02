import {
  accessConfigResponseSchema,
  healthResponseSchema,
  PRODUCTION_API_ORIGIN,
  PRODUCTION_WEB_ORIGIN,
  readinessResponseSchema,
} from "@dexera/contracts";

const REQUEST_TIMEOUT_MS = 10_000;
const CLOUDFLARE_BEACON_SOURCE = "https://static.cloudflareinsights.com/beacon.min.js";
const SCRIPT_SOURCE_ATTRIBUTE = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/iu;

export class SmokeCheckError extends Error {
  constructor(check, { status = "invalid", requestId }) {
    super(`Production smoke check failed: check=${check} status=${status} requestId=${requestId}`);
    this.name = "SmokeCheckError";
    this.check = check;
    this.status = status;
    this.requestId = requestId;
  }
}

function failure(check, response, requestId) {
  throw new SmokeCheckError(check, { status: response?.status ?? "network", requestId });
}

async function fetchCheck(check, url, requestId, fetchImpl, init = {}) {
  try {
    return await fetchImpl(url, {
      ...init,
      headers: { ...init.headers, "x-request-id": requestId },
      redirect: init.redirect ?? "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    failure(check, null, requestId);
  }
}

async function responseText(check, response, requestId, maximumBytes) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel();
        failure(check, response, requestId);
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    failure(check, response, requestId);
  }
}

function hasScriptSource(body, source) {
  return (body.match(/<script\b[^>]*>/giu) ?? []).some((script) => {
    const match = SCRIPT_SOURCE_ATTRIBUTE.exec(script);
    return match?.[1] === source || match?.[2] === source;
  });
}

async function validatedJson(check, url, schema, requestId, fetchImpl) {
  const response = await fetchCheck(check, url, requestId, fetchImpl);
  if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) {
    failure(check, response, requestId);
  }
  if (response.headers.get("x-request-id") !== requestId) failure(check, response, requestId);
  let payload;
  try {
    payload = JSON.parse(await responseText(check, response, requestId, 65_536));
  } catch {
    failure(check, response, requestId);
  }
  const result = schema.safeParse(payload);
  if (!result.success) failure(check, response, requestId);
  return result.data;
}

function assertSecurityHeaders(check, response, requestId) {
  const policy = response.headers.get("content-security-policy") ?? "";
  if (
    response.headers.get("strict-transport-security") !== "max-age=31536000; includeSubDomains" ||
    response.headers.get("x-content-type-options") !== "nosniff" ||
    response.headers.get("x-frame-options") !== "DENY" ||
    !policy.includes(`connect-src 'self' ${PRODUCTION_API_ORIGIN}`) ||
    !policy.includes("https://static.cloudflareinsights.com/beacon.min.js") ||
    !policy.includes("frame-ancestors 'none'")
  ) {
    failure(check, response, requestId);
  }
}

export async function checkWorker(fetchImpl = globalThis.fetch) {
  const healthId = crypto.randomUUID();
  await validatedJson(
    "worker.health",
    `${PRODUCTION_API_ORIGIN}/health`,
    healthResponseSchema,
    healthId,
    fetchImpl,
  );
  const readinessId = crypto.randomUUID();
  await validatedJson(
    "worker.readiness",
    `${PRODUCTION_API_ORIGIN}/ready`,
    readinessResponseSchema,
    readinessId,
    fetchImpl,
  );
}

async function checkAccessConfiguration(expectedWaitlistEnabled, fetchImpl) {
  const requestId = crypto.randomUUID();
  const payload = await validatedJson(
    "pages.api-config",
    `${PRODUCTION_API_ORIGIN}/access/config`,
    accessConfigResponseSchema,
    requestId,
    fetchImpl,
  );
  if (
    expectedWaitlistEnabled !== undefined &&
    payload.waitlistEnabled !== expectedWaitlistEnabled
  ) {
    throw new SmokeCheckError("pages.api-config", { requestId });
  }
}

async function checkLocalizedLanding(locale, expectedWaitlistEnabled, fetchImpl) {
  const check = `pages.locale-${locale}`;
  const requestId = crypto.randomUUID();
  const response = await fetchCheck(
    check,
    `${PRODUCTION_WEB_ORIGIN}/${locale}`,
    requestId,
    fetchImpl,
  );
  if (response.headers.get("x-request-id") !== requestId) failure(check, response, requestId);
  assertSecurityHeaders(check, response, requestId);
  if (!expectedWaitlistEnabled) {
    if (
      response.status !== 302 ||
      response.headers.get("location") !== `${PRODUCTION_WEB_ORIGIN}/${locale}/sign-in`
    ) {
      failure(check, response, requestId);
    }
    return;
  }
  if (response.status !== 200 || !response.headers.get("content-type")?.startsWith("text/html")) {
    failure(check, response, requestId);
  }
  const body = await responseText(check, response, requestId, 2_097_152);
  if (
    !body.includes(`<html lang="${locale}"`) ||
    !body.includes(`rel="canonical" href="${PRODUCTION_WEB_ORIGIN}/${locale}"`) ||
    !body.includes(`hreflang="en" href="${PRODUCTION_WEB_ORIGIN}/en"`) ||
    !body.includes(`hreflang="fr" href="${PRODUCTION_WEB_ORIGIN}/fr"`)
  ) {
    failure(check, response, requestId);
  }
}

async function checkStaticShell(fetchImpl) {
  const check = "pages.static-shell";
  const requestId = crypto.randomUUID();
  const response = await fetchCheck(
    check,
    `${PRODUCTION_WEB_ORIGIN}/en/sign-in`,
    requestId,
    fetchImpl,
  );
  if (response.status !== 200 || !response.headers.get("content-type")?.startsWith("text/html")) {
    failure(check, response, requestId);
  }
  assertSecurityHeaders(check, response, requestId);
  const body = await responseText(check, response, requestId, 2_097_152);
  if (
    !body.includes('<div id="root"></div>') ||
    !body.includes('<script type="module"') ||
    !hasScriptSource(body, CLOUDFLARE_BEACON_SOURCE)
  ) {
    failure(check, response, requestId);
  }
}

export async function checkPages(expectedWaitlistEnabled, fetchImpl = globalThis.fetch) {
  await checkAccessConfiguration(expectedWaitlistEnabled, fetchImpl);
  await checkLocalizedLanding("en", expectedWaitlistEnabled, fetchImpl);
  await checkLocalizedLanding("fr", expectedWaitlistEnabled, fetchImpl);
  await checkStaticShell(fetchImpl);
}

export async function checkRecovery(fetchImpl = globalThis.fetch) {
  const healthId = crypto.randomUUID();
  await validatedJson(
    "recovery.health",
    `${PRODUCTION_API_ORIGIN}/health`,
    healthResponseSchema,
    healthId,
    fetchImpl,
  );
  await checkAccessConfiguration(undefined, fetchImpl);
  await checkStaticShell(fetchImpl);
}
