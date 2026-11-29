"use client";

import type { InstrumentId } from "@dexera/api-client";
import { useCallback, useState } from "react";
import { WEB_API } from "@/lib/web-api";
import styles from "./market-logo.module.css";
import { carriedLogo, monogram } from "./market-logos";

type Size = 20 | 24 | 28;

/** Logos this page has shown, so a row that comes back shows its logo at once. */
const shown = new Set<string>();

/**
 * A market's logo in its brand colors, in a circle of fixed size. The app carries the logo, or
 * asks our server for the venue's; the symbol's first letters stand in for one that is missing or
 * on its way from the venue. Decorative: the symbol or name beside it says which asset it is.
 */
export function MarketLogo({ market, size = 28 }: { market: InstrumentId; size?: Size }) {
  // A logo's state is its own: another market starts over.
  return <Logo key={market} market={market} size={size} />;
}

function Logo({ market, size }: { market: InstrumentId; size: Size }) {
  const carried = carriedLogo(market);
  const src = carried ?? WEB_API.marketLogo(market);
  const [state, setState] = useState<"waiting" | "shown" | "missing">(
    shown.has(src) ? "shown" : "waiting",
  );
  const settle = useCallback(
    (image: HTMLImageElement | null) => {
      // It may have settled before React attached the handlers.
      if (!image?.complete) return;
      if (image.naturalWidth > 0) shown.add(src);
      setState(image.naturalWidth > 0 ? "shown" : "missing");
    },
    [src],
  );
  // A carried logo arrives at once, and letters that flash before it would only distract.
  const letters = state === "missing" || (state === "waiting" && !carried);
  return (
    <span
      className={styles.logo}
      data-size={size}
      data-state={state}
      data-source={carried ? "carried" : "venue"}
      aria-hidden="true"
    >
      {letters && monogram(market)}
      {state !== "missing" && (
        // A small SVG, so the image optimizer has nothing to do.
        <img
          ref={settle}
          className={styles.image}
          src={src}
          width={size}
          height={size}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={(event) => settle(event.currentTarget)}
          onError={() => setState("missing")}
        />
      )}
    </span>
  );
}
