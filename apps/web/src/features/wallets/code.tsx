"use client";

import { Tick02Icon, Wallet01Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { CSSProperties } from "react";
import { encode } from "uqr";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Icon } from "@/components/icon/icon";
import styles from "./code.module.css";

/** Finders are 7 wide in each corner but one. */
const EYE = 7;
/** Modules left out in the middle, for the mark: the code's own correction makes up for them. */
const MARK = 11;
/** Dots come in from the middle, in this many steps. */
const RINGS = 8;

/** The dots, by how far from the middle they are. */
function dots(data: readonly (readonly boolean[])[], size: number): string[] {
  const rings: string[] = Array.from({ length: RINGS }, () => "");
  const middle = (size - 1) / 2;
  for (const [y, row] of data.entries()) {
    for (const [x, dark] of row.entries()) {
      const eye =
        (x < EYE && y < EYE) || (x >= size - EYE && y < EYE) || (x < EYE && y >= size - EYE);
      const far = Math.max(Math.abs(x - middle), Math.abs(y - middle));
      if (!dark || eye || far <= MARK / 2) continue;
      const ring = Math.min(RINGS - 1, Math.floor((far / middle) * RINGS));
      rings[ring] += `M${x + 0.05} ${y + 0.5}a.45 .45 0 1 0 .9 0a.45 .45 0 1 0 -.9 0`;
    }
  }
  return rings;
}

/** A code a camera reads in either theme, dark on light. Pressing it copies it. */
export function Code({
  value,
  copied,
  onCopy,
}: {
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  const reduced = useReducedMotion();
  const { data, size } = encode(value, { border: 0, ecc: "M" });
  const eyes = [
    [0, 0],
    [size - EYE, 0],
    [0, size - EYE],
  ] as const;
  return (
    <motion.div
      className={styles.code}
      initial={reduced ? false : { opacity: 0, scale: 0.94, rotateY: -28 }}
      animate={{ opacity: 1, scale: 1, rotateY: 0 }}
      transition={motionTokens.spring.smooth}
    >
      <div className={styles.face}>
        <svg
          role="img"
          aria-label="Code for your wallet app"
          viewBox={`-3 -3 ${size + 6} ${size + 6}`}
        >
          {dots(data, size).map((path, ring) => (
            <path
              // Rings never change place.
              key={ring}
              className={styles.ring}
              style={{ "--ring": ring } as CSSProperties}
              d={path}
            />
          ))}
          {eyes.map(([x, y]) => (
            <g key={`${x}:${y}`} transform={`translate(${x} ${y})`}>
              <rect className={styles.eye} x={0.5} y={0.5} width={6} height={6} rx={1.9} />
              <rect x={2} y={2} width={3} height={3} rx={1} />
            </g>
          ))}
        </svg>
        <span className={styles.mark}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={copied ? "copied" : "wallet"}
              initial={{ opacity: 0, ...(!reduced && { scale: 0.6 }) }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, ...(!reduced && { scale: 0.6 }) }}
              transition={motionTokens.spring.snappy}
            >
              <Icon icon={copied ? Tick02Icon : Wallet01Icon} size={26} />
            </motion.span>
          </AnimatePresence>
        </span>
        {/* The dock has the same for the keyboard and screen readers. */}
        <button
          type="button"
          className={styles.copy}
          tabIndex={-1}
          aria-hidden="true"
          onClick={onCopy}
        />
      </div>
      {/* How long the code is still good for. */}
      <svg className={styles.time} viewBox="0 0 100 100" aria-hidden="true">
        <rect x={0.75} y={0.75} width={98.5} height={98.5} rx={5.5} pathLength={1} />
      </svg>
    </motion.div>
  );
}
