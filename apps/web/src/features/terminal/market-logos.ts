/** Base assets with a logo in `public/assets/markets`; see UI-SOURCES.md for the source. */
export const LOGO_ASSETS: ReadonlySet<string> = new Set([
  "BTC",
  "ETH",
  "SOL",
  "HYPE",
  "XRP",
  "DOGE",
  "LINK",
  "AVAX",
  "SUI",
  "ARB",
]);

/** The public path of the asset's logo, or null for an asset without one. */
export function logoPath(base: string): string | null {
  return LOGO_ASSETS.has(base) ? `/assets/markets/${base.toLowerCase()}.svg` : null;
}
