import { getHealth, type HealthResponse } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { logEvent } from "@/lib/server/log";
import { json } from "@/lib/server/responses";
import { WEB_API } from "@/lib/web-api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    // Readiness covers auth configuration and D1, so deploy checks prove more than liveness.
    const health = await getHealth(await apiTransport(), { path: "/readyz" });
    return json<HealthResponse>(health);
  } catch {
    logEvent("api_health_unavailable", { route: WEB_API.health, status: 503 });
    return json<Pick<HealthResponse, "status">>({ status: "unavailable" }, 503);
  }
}
