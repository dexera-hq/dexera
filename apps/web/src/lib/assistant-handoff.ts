import type { InstrumentId } from "@dexera/api-client";
import type { Route } from "next";
import { ROUTES } from "./routes";

const STORAGE_KEY = "dexera:era-prompt";
/** Staged prompts expire after a minute so a later visit to the terminal never fires a stale one. */
const TTL_MS = 60_000;

type StagedPrompt = {
  prompt: string;
  createdAt: number;
};

/** Stages a one-shot prompt for Era so navigating to the terminal sends it automatically. */
export function stageEraPrompt(prompt: string, now = Date.now()): void {
  const trimmed = prompt.trim();
  if (!trimmed || typeof window === "undefined") return;
  try {
    const payload: StagedPrompt = { prompt: trimmed, createdAt: now };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Private browsing or blocked storage: navigation still works, just without auto-send.
  }
}

/** Reads and removes any fresh staged Era prompt. Returns null if absent, expired or malformed. */
export function consumeEraPrompt(now = Date.now()): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(STORAGE_KEY);
    const parsed: unknown = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof (parsed as StagedPrompt).prompt !== "string" ||
      typeof (parsed as StagedPrompt).createdAt !== "number"
    ) {
      return null;
    }
    const { prompt, createdAt } = parsed as StagedPrompt;
    const trimmed = prompt.trim();
    if (!trimmed || now - createdAt > TTL_MS || createdAt - now > TTL_MS) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/** Terminal URL targeting the most relevant market for a calendar event. */
export function terminalAskHref(instrument?: InstrumentId): Route {
  const target = instrument ?? ("BTC-PERP" as InstrumentId);
  return `${ROUTES.terminal}?instrument=${encodeURIComponent(target)}` as Route;
}
