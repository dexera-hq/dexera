import styles from "./market-logo.module.css";

/** Base assets with a logo in `public/assets/markets`; see UI-SOURCES.md for the source. */
const LOGOS = new Set(["BTC", "ETH", "SOL", "HYPE", "XRP", "DOGE", "LINK", "AVAX", "SUI", "ARB"]);

/**
 * An asset's logo in its brand colors, or a monogram for assets without one. Decorative: the
 * symbol or name beside it says which asset it is.
 */
export function MarketLogo({ base, size = 28 }: { base: string; size?: 20 | 28 }) {
  if (!LOGOS.has(base)) {
    return (
      <span className={styles.mark} data-size={size} aria-hidden="true">
        {base.slice(0, 1)}
      </span>
    );
  }
  return (
    // A static SVG, so the image optimizer has nothing to do.
    <img
      className={styles.logo}
      src={`/assets/markets/${base.toLowerCase()}.svg`}
      width={size}
      height={size}
      alt=""
      draggable={false}
    />
  );
}
