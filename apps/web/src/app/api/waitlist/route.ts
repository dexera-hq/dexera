import { isWaitlistRequest, joinWaitlist } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Joins the waitlist. The Rust API validates the address, stores it and enforces the limit. */
export const POST = apiRoute(
  { event: "waitlist_unavailable", domain: "waitlist", sameOrigin: true },
  (request) =>
    withJson(request, isWaitlistRequest, async (body) =>
      emptyResponse(await joinWaitlist(await apiTransport(), body)),
    ),
);
