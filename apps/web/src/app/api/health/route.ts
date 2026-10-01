import { getHealth } from "@dexera/api-client";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    const baseUrl = process.env.DEXERA_API_ORIGIN;
    if (!baseUrl) throw new Error("API origin is not configured");

    const health = await getHealth({ baseUrl, signal: AbortSignal.timeout(3000) });
    return NextResponse.json(health, { headers });
  } catch {
    console.error(
      JSON.stringify({ event: "api_health_unavailable", route: "/api/health", status: 503 }),
    );
    return NextResponse.json({ status: "unavailable" }, { status: 503, headers });
  }
}
