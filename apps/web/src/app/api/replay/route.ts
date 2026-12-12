import { getReplay, isInstrumentId, isInterval, isWalletId } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, integerParam, onlyParams } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const GET = apiRoute({ event: "replay_unavailable", domain: "market" }, async (request) => {
  const url = new URL(request.url);
  if (
    !onlyParams(url, [
      "instrument",
      "chart_interval",
      "start_ms",
      "end_ms",
      "version",
      "step",
      "entered",
      "side",
      "exit",
      "wallet",
      "number",
    ])
  )
    return invalidRequest();
  const read = (name: string) =>
    integerParam(url.searchParams.get(name), 0, Number.MAX_SAFE_INTEGER);
  const instrument = url.searchParams.get("instrument");
  const chart_interval = url.searchParams.get("chart_interval") ?? undefined;
  const start_ms = read("start_ms"),
    step = read("step"),
    entered = read("entered"),
    exit = read("exit"),
    number = read("number");
  const end_ms = read("end_ms");
  const version = url.searchParams.get("version") ?? undefined;
  const side = url.searchParams.get("side") ?? undefined;
  const wallet = url.searchParams.get("wallet") ?? undefined;
  if (
    !isInstrumentId(instrument) ||
    (chart_interval !== undefined && !isInterval(chart_interval)) ||
    start_ms == null ||
    end_ms === null ||
    (version !== undefined && !/^[a-f0-9]{64}$/.test(version)) ||
    step === null ||
    entered === null ||
    exit === null ||
    number === null ||
    (side !== undefined && side !== "long" && side !== "short") ||
    (wallet !== undefined && !isWalletId(wallet))
  )
    return invalidRequest();
  return withSession(async (token) =>
    resultResponse(
      await getReplay(
        await apiTransport(),
        token,
        {
          instrument,
          chart_interval,
          start_ms,
          step,
          entered,
          side,
          exit,
          wallet,
          number,
          end_ms,
          version,
        },
        { signal: request.signal },
      ),
    ),
  );
});
