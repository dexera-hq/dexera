"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import { SITE } from "@/lib/site";
import styles from "./auth-page.module.css";

/**
 * Shown for the moment the dashboard takes to load after signing in, never as a stop: there is
 * nothing to press. A ring closes around a tick while the dashboard's request is under way.
 */
export function Welcome({ name, created }: { name: string; created: boolean }) {
  const reduce = !!useReducedMotion();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const draw = (delay: number, duration: number) =>
    reduce
      ? { duration: 0 }
      : {
          pathLength: { duration, ease: [...motionTokens.ease.inOut], delay },
          opacity: { duration: motionTokens.duration.instant, delay },
        };
  return (
    <div className={styles.welcome}>
      <svg className={styles.tick} viewBox="0 0 48 48" aria-hidden="true">
        <g transform="rotate(-90 24 24)">
          <motion.circle
            cx="24"
            cy="24"
            r="22.25"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            initial={reduce ? false : { pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={draw(0.08, motionTokens.duration.considered)}
          />
        </g>
        <motion.path
          d="M15.5 24.5l5.5 5.5 11.5-12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={reduce ? false : { pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={draw(0.4, motionTokens.duration.standard)}
        />
      </svg>
      <h1 ref={heading} tabIndex={-1} className={styles.welcomeTitle}>
        {created ? `Welcome to ${SITE.name}, ${name}` : `Welcome back, ${name}`}
      </h1>
      <TextShimmer as="p" className={styles.welcomeNote}>
        Opening your dashboard
      </TextShimmer>
    </div>
  );
}
