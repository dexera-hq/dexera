"use client";

import type { InstrumentId } from "@dexera/api-client";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { LoadingShape } from "@/components/loading/loading";
import { useArrival } from "@/components/loading/use-arrival";
import { WEB_API } from "@/lib/web-api";
import styles from "./market-logo.module.css";
import { carriedLogo, monogram } from "./market-logos";

type Size = 16 | 20 | 24 | 28;

/** How long a logo that failed is not asked for again, so a search that redraws does not retry. */
const MISSING_MS = 60_000;

/** Logos this page has shown, so a row that comes back shows its logo at once. */
const shown = new Set<string>();
/** When each logo that did not come was found missing. */
const missing = new Map<string, number>();

type State = "served" | "waiting" | "shown" | "missing";

function known(src: string): State | null {
  if (shown.has(src)) return "shown";
  const since = missing.get(src);
  return since !== undefined && performance.now() - since < MISSING_MS ? "missing" : null;
}

const never = () => () => undefined;

/** True while rendering on the server and for what hydrates its HTML. */
const useServed = () =>
  useSyncExternalStore(
    never,
    () => false,
    () => true,
  );

/**
 * A market's logo in its brand colors, in a circle of fixed size. The app carries the logo, or
 * asks our server for the venue's. A skeleton stands in for one that takes a while, and the
 * symbol's first letters for one that is missing, which nothing shows before it is known.
 * Decorative: the symbol or name beside it says which asset it is.
 */
export function MarketLogo({ market, size = 28 }: { market: InstrumentId; size?: Size }) {
  // A logo's state is its own: another market starts over.
  return <Logo key={market} market={market} size={size} />;
}

function Logo({ market, size }: { market: InstrumentId; size: Size }) {
  const carried = carriedLogo(market);
  const src = carried ?? WEB_API.marketLogo(market);
  const served = useServed();
  const circle = useRef<HTMLSpanElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<State>(() => known(src) ?? (served ? "served" : "waiting"));
  const [atOnce] = useState(state !== "waiting");
  // Its skeleton is fading out.
  const [leaving, setLeaving] = useState(false);

  const giveUp = useCallback(() => {
    missing.set(src, performance.now());
    setLeaving(true);
    setState("missing");
  }, [src]);
  const gone = useCallback(() => setLeaving(false), []);
  const waiting = state === "served" || state === "waiting";
  const { asked, late } = useArrival(circle, waiting, atOnce, giveUp);

  const settle = (next: "shown" | "missing") => {
    if (state === next) return;
    if (next === "shown") shown.add(src);
    else missing.set(src, performance.now());
    setLeaving(late !== null);
    setState(next);
  };

  useLayoutEffect(() => {
    const node = image.current;
    if (!node) return;
    // It may have settled before React attached the handlers.
    if (!node.complete || !node.hasAttribute("src")) {
      setState((now) => (now === "served" ? "waiting" : now));
    } else if (node.naturalWidth > 0) {
      shown.add(src);
      setState("shown");
    } else {
      missing.set(src, performance.now());
      setState("missing");
    }
  }, [src]);

  const shape = waiting ? late : leaving ? "out" : null;
  const arrived = leaving ? styles.arrived : undefined;
  return (
    <span
      ref={circle}
      className={styles.logo}
      data-size={size}
      data-state={state}
      data-source={carried ? "carried" : "venue"}
      aria-hidden="true"
    >
      {state === "missing" && <span className={arrived}>{monogram(market)}</span>}
      {state !== "missing" && (
        // A small SVG, so the image optimizer has nothing to do.
        <img
          ref={image}
          className={[styles.image, arrived].filter(Boolean).join(" ")}
          src={asked ? src : undefined}
          width={size}
          height={size}
          alt=""
          // A lazy image does not hold up the page's load event.
          loading={atOnce && state === "shown" ? "eager" : "lazy"}
          decoding={state === "shown" ? "sync" : "async"}
          draggable={false}
          onLoad={() => settle("shown")}
          onError={() => settle("missing")}
        />
      )}
      {shape && <LoadingShape show={shape} onGone={gone} />}
    </span>
  );
}
