"use client";

import { Coins01Icon } from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icon/icon";
import styles from "./calendar.module.css";
import { CRYPTO_REGION, flagSrc } from "./calendar-model";

const DIMENSIONS = {
  sm: { width: 16, height: 12, icon: 11 },
  md: { width: 20, height: 15, icon: 12 },
} as const;

/** Crisp 4:3 country flag (or crypto icon for crypto schedules), decorative beside a currency or
 *  country label. Served from static SVG assets so flags render identically across every OS.
 *  Loaded at once and decoded with the row, so rows that appear never blink an empty frame. */
export function CountryFlag({ country, size = "md" }: { country: string; size?: "sm" | "md" }) {
  const dim = DIMENSIONS[size];
  if (country === CRYPTO_REGION) {
    return (
      <span className={styles.flagCrypto} data-size={size} aria-hidden="true">
        <Icon icon={Coins01Icon} size={dim.icon} />
      </span>
    );
  }
  const src = flagSrc(country);
  if (!src) {
    return (
      <span className={styles.flagFallback} data-size={size} aria-hidden="true">
        {country.slice(0, 2).toUpperCase()}
      </span>
    );
  }
  return (
    <span className={styles.flagFrame} data-size={size} aria-hidden="true">
      <img
        className={styles.flagImg}
        src={src}
        width={dim.width}
        height={dim.height}
        alt=""
        decoding="sync"
        draggable={false}
      />
    </span>
  );
}
