import styles from "./market-logo.module.css";
import { logoPath } from "./market-logos";

/**
 * An asset's logo in its brand colors, or a monogram for assets without one. Decorative: the
 * symbol or name beside it says which asset it is.
 */
export function MarketLogo({ base, size = 28 }: { base: string; size?: 20 | 28 }) {
  const src = logoPath(base);
  if (!src) {
    return (
      <span className={styles.mark} data-size={size} aria-hidden="true">
        {base.slice(0, 1)}
      </span>
    );
  }
  return (
    // A static SVG, so the image optimizer has nothing to do.
    <img className={styles.logo} src={src} width={size} height={size} alt="" draggable={false} />
  );
}
