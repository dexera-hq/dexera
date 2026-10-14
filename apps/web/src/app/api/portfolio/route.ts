import { getPortfolio } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { portfolioQuery } from "@/lib/server/portfolio";
import { apiRoute } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = apiRoute(
  { event: "portfolio_unavailable", domain: "portfolio" },
  async (request) => {
    const query = portfolioQuery(new URL(request.url));
    if (!query) return invalidRequest();
    return withSession(async (token) =>
      resultResponse(
        await getPortfolio(await apiTransport(), token, query, { signal: request.signal }),
      ),
    );
  },
);
