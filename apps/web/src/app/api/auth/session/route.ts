import { createSession, deleteSession } from "@dexera/api-client";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";
import { isSameOrigin, jsonObject } from "@/lib/server/request";
import {
  failureResponse,
  forbidden,
  invalidRequest,
  noStore,
  unavailableResponse,
} from "@/lib/server/responses";
import {
  expiredSessionCookie,
  SESSION_COOKIE,
  sessionCookie,
  sessionToken,
} from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Verifies a code and stores the session token in an HttpOnly cookie. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return forbidden();
  const body = await jsonObject(request);
  if (
    typeof body?.email !== "string" ||
    body.email.length > 254 ||
    typeof body.code !== "string" ||
    body.code.length > 16
  ) {
    return invalidRequest();
  }
  try {
    const result = await createSession(await apiTransport(), {
      email: body.email,
      code: body.code,
    });
    if (!result.ok) return failureResponse(result);
    const { token, expires_at_ms, account, account_created } = result.data;
    const response = NextResponse.json({ account, account_created }, { headers: noStore });
    response.cookies.set(sessionCookie(token, expires_at_ms));
    return response;
  } catch {
    return unavailableResponse("auth_session_unavailable");
  }
}

/** Revokes the session, then clears the cookie. A failed revoke keeps the cookie for a retry. */
export async function DELETE(request: Request) {
  if (!isSameOrigin(request)) return forbidden();
  const token = sessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  let revoked = true;
  if (token) {
    try {
      const result = await deleteSession(await apiTransport(), token);
      revoked = result.ok || result.status === 401;
    } catch {
      revoked = false;
    }
  }
  if (!revoked) return unavailableResponse("auth_sign_out_unavailable");
  const response = new NextResponse(null, { status: 204, headers: noStore });
  response.cookies.set(expiredSessionCookie);
  return response;
}
