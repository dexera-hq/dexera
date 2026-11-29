"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type HTMLAttributes, useLayoutEffect, useRef, useState } from "react";
import { LoadingShape } from "@/components/loading/loading";
import { ArcImage } from "../lib/arc-provider";
import { motionTokens } from "../lib/motion-tokens";
import styles from "./avatar.module.css";
export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  name: string;
  src?: string;
  size?: "sm" | "md" | "lg" | "xl";
  status?: "online" | "offline";
}
export function Avatar({ name, src, size = "md", status, className, ...props }: AvatarProps) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
  const reduceMotion = !!useReducedMotion();
  const image = useRef<HTMLImageElement>(null);
  const [failedSrc, setFailedSrc] = useState<string>();
  // Dexera: the photo still downloading, shown as a skeleton.
  const [pendingSrc, setPendingSrc] = useState<string>();
  // A photo that is already decoded shows at once. One that is still loading waits, then fades in from a soft blur.
  useLayoutEffect(() => {
    const node = image.current;
    if (!node || node.complete) return;
    node.dataset.loading = "";
    setPendingSrc(src);
  }, [src]);
  const showImage = src && failedSrc !== src;
  return (
    <span
      {...props}
      className={[styles.avatar, styles[size], className].filter(Boolean).join(" ")}
      role="img"
      aria-label={`${name}${status ? `, ${status}` : ""}`}
    >
      {showImage ? (
        <ArcImage
          key={src}
          ref={image}
          src={src}
          alt=""
          fill
          sizes={size === "xl" ? "88px" : size === "lg" ? "48px" : size === "md" ? "36px" : "28px"}
          onLoad={(event) => {
            delete event.currentTarget.dataset.loading;
            setPendingSrc(undefined);
          }}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <span className={src ? styles.fallback : undefined} aria-hidden="true">
          {initials}
        </span>
      )}
      {showImage && pendingSrc === src && <LoadingShape />}
      <AnimatePresence initial={false}>
        {status && (
          <motion.i
            key={status}
            className={[styles.status, styles[status]].join(" ")}
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{
              opacity: 0,
              scale: 0.6,
              transition: { duration: reduceMotion ? 0 : motionTokens.duration.fast },
            }}
            transition={reduceMotion ? { duration: 0 } : motionTokens.spring.snappy}
          />
        )}
      </AnimatePresence>
    </span>
  );
}
