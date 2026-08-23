import {
  normalizeApiOrigin,
  PRODUCTION_API_ORIGIN,
  PRODUCTION_WEB_ORIGIN,
} from "../security-headers.ts";

const apiOrigin = normalizeApiOrigin(process.env.PRODUCTION_API_URL ?? "");
const webOrigin = normalizeApiOrigin(process.env.PRODUCTION_WEB_ORIGIN ?? "");

if (apiOrigin !== PRODUCTION_API_ORIGIN || webOrigin !== PRODUCTION_WEB_ORIGIN) {
  throw new Error(
    `Production origins require a reviewed code change; expected ${PRODUCTION_WEB_ORIGIN} and ${PRODUCTION_API_ORIGIN}`,
  );
}
