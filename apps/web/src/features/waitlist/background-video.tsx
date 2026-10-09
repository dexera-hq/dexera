"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import styles from "./waitlist.module.css";

/**
 * Full-bleed background. The encoded file plays forward and then in reverse, so a native
 * `loop` turns around smoothly without seeking. The still image stays underneath: it shows
 * before playback starts, when autoplay is blocked, under reduced motion and with Save-Data.
 */
export function BackgroundVideo() {
  const reduce = useReducedMotion();
  const [allowed, setAllowed] = useState(false);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    setAllowed(!reduce && connection?.saveData !== true);
  }, [reduce]);

  return (
    <div className={styles.media} aria-hidden="true">
      {/* A plain img: the still is pre-sized, and no image optimizer runs on Workers. */}
      <img className={styles.still} src="/media/waitlist-poster.webp" alt="" fetchPriority="high" />
      {allowed && (
        <video
          className={styles.video}
          data-playing={playing || undefined}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          onPlaying={() => setPlaying(true)}
        >
          <source src="/media/waitlist-720.mp4" type="video/mp4" media="(max-width: 960px)" />
          <source src="/media/waitlist-1080.mp4" type="video/mp4" />
        </video>
      )}
      <div className={styles.scrim} />
    </div>
  );
}
