import {
  API_LIMITS,
  deleteJournalEntry,
  getJournalEntry,
  isJournalDraft,
  isJournalVersion,
  isWalletId,
  type JournalRef,
  putJournalEntry,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, onlyParams, withJson } from "@/lib/server/request";
import { emptyResponse, invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type Context = { params: Promise<{ wallet: string; number: string }> };
async function reference(request: Request, context: Context): Promise<JournalRef | undefined> {
  const { wallet, number } = await context.params;
  const parsed = Number(number);
  return onlyParams(new URL(request.url), []) &&
    isWalletId(wallet) &&
    /^[1-9][0-9]{0,9}$/.test(number) &&
    parsed <= 0xffff_ffff
    ? { wallet_id: wallet, trade_number: parsed }
    : undefined;
}
export const GET = apiRoute<Context>(
  { event: "journal_read_unavailable", domain: "journal" },
  (request, context) =>
    withSession(async (token) => {
      const trade = await reference(request, context);
      return trade
        ? resultResponse(
            await getJournalEntry(await apiTransport(), token, trade, { signal: request.signal }),
          )
        : invalidRequest();
    }),
);
export const PUT = apiRoute<Context>(
  { event: "journal_save_unavailable", domain: "journal", sameOrigin: true },
  (request, context) =>
    withSession(async (token) => {
      const trade = await reference(request, context);
      return trade
        ? withJson(
            request,
            isJournalDraft,
            async (body) =>
              resultResponse(
                await putJournalEntry(await apiTransport(), token, trade, body, {
                  signal: request.signal,
                }),
              ),
            API_LIMITS.journal_body_bytes,
          )
        : invalidRequest();
    }),
);
export const DELETE = apiRoute<Context>(
  { event: "journal_delete_unavailable", domain: "journal", sameOrigin: true },
  (request, context) =>
    withSession(async (token) => {
      const trade = await reference(request, context);
      return trade
        ? withJson(request, isJournalVersion, async (body) =>
            emptyResponse(
              await deleteJournalEntry(await apiTransport(), token, trade, body, {
                signal: request.signal,
              }),
            ),
          )
        : invalidRequest();
    }),
);
