import { type DemoPortfolio, parseDemoPortfolio } from "./model";

export const DEMO_SOURCE = "/demo/portfolio-v1.json";
const MAX_BYTES = 100_000;

/** A bounded, cancellable static-asset load. It carries no account or wallet data. */
export async function loadPortfolioDemo(signal: AbortSignal): Promise<DemoPortfolio> {
  const response = await fetch(DEMO_SOURCE, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    cache: "no-store",
    credentials: "omit",
  });
  if (!response.body) throw new Error("Portfolio demo unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw new Error("Portfolio demo too large");
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    if (!response.ok) throw new Error("Portfolio demo unavailable");
    return parseDemoPortfolio(JSON.parse(text));
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
