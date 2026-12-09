import type { ApiResult, ApiTransport, SessionToken } from "@dexera/api-client";
import { apiTransport } from "./api";
import { apiRoute } from "./request";
import { invalidRequest, resultResponse } from "./responses";
import { withSession } from "./session";

/** What an Intelligence read sends the API, besides the query. */
type Read<Query, Data> = (
  transport: ApiTransport,
  token: SessionToken,
  query: Query,
  options: { signal: AbortSignal },
) => Promise<ApiResult<Data>>;

/** The request's query, or the answer to a malformed one: undefined is an invalid request. */
type Parse<Query, Context> = (
  request: Request,
  context: Context,
) => Query | Response | undefined | Promise<Query | Response | undefined>;

/**
 * An Intelligence read: `parse` checks the request's shape, then `read` asks the API for the
 * session and its answer passes through. The query's type is `read`'s, so a response `parse`
 * answers with never passes for one. A failure is an outage in the words of `domain`, the
 * news or the market context around it.
 */
export function intelligenceRoute<Query, Data, Context = unknown>(
  domain: "news" | "context",
  parse: Parse<NoInfer<Query>, Context>,
  read: Read<Query, Data>,
) {
  return apiRoute<Context>({ event: `${domain}_unavailable`, domain }, async (request, context) => {
    const query = await parse(request, context);
    if (query === undefined) return invalidRequest();
    if (query instanceof Response) return query;
    return withSession(async (token) =>
      resultResponse(await read(await apiTransport(), token, query, { signal: request.signal })),
    );
  });
}

/** The query of an Intelligence read that takes none. */
export const NO_QUERY = () => ({});
