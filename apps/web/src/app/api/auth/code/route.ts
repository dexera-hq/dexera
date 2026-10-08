import { requestEmailCode } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";
import { clientAddress, isSameOrigin, jsonObject } from "@/lib/server/request";
import {
  failureResponse,
  forbidden,
  invalidRequest,
  noStore,
  unavailableResponse,
} from "@/lib/server/responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Sends a sign-in code. The Rust API validates the address and enforces rate limits. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return forbidden();
  const body = await jsonObject(request);
  if (typeof body?.email !== "string" || body.email.length > 254) return invalidRequest();
  try {
    const result = await requestEmailCode(await apiTransport(), {
      email: body.email,
      client: clientAddress(request),
    });
    if (!result.ok) return failureResponse(result);
    return NextResponse.json(result.data, { status: 202, headers: noStore });
  } catch {
    return unavailableResponse("auth_code_unavailable");
  }
}
