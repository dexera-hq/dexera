"use client";

import type { ReactNode } from "react";
import { type SkulletConfig, SkulletProvider } from "skullet/react";
import { HOLD_MS, reveal } from "./policy";

/** Resolved on the root element, so it reads only the theme's own tokens. */
const FILL = "color-mix(in oklab, var(--border-strong) 38%, var(--surface))";

/**
 * The one look of every skeleton: Arc's tokens, a pulse (composited, so it never repaints beside
 * live data) and one reveal. `remember` is off so no account's content is ever stored in the
 * browser, and `debug` so a URL cannot show what a skeleton was measured from.
 */
const CONFIG: SkulletConfig = {
  // Arc's tokens already follow the theme, so both modes read the same ones.
  mode: "light",
  theme: {
    light: { base: FILL, highlight: FILL },
    dark: { base: FILL, highlight: FILL },
    radius: "var(--radius-small)",
    animation: "pulse",
    speed: "slow",
  },
  reveal: { hold: HOLD_MS, choose: reveal },
  remember: false,
  debug: false,
};

export function LoadingProvider({ children }: { children: ReactNode }) {
  return <SkulletProvider {...CONFIG}>{children}</SkulletProvider>;
}
