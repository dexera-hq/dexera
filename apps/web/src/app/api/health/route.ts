import { getHealth } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    // Readiness covers auth configuration and D1, so deploy checks prove more than liveness.
    const health = await getHealth({
      ...(await apiTransport()),
      path: "/readyz",
      signal: AbortSignal.timeout(3000),
    });
    return NextResponse.json(health, { headers });
  } catch {
    console.error(
      JSON.stringify({ event: "api_health_unavailable", route: "/api/health", status: 503 }),
    );
    return NextResponse.json({ status: "unavailable" }, { status: 503, headers });
  }
}
