import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

type ScrollScrubVideoProps = {
  className?: string;
  src: string;
};

/**
 * Higher converges on the scroll position faster.
 *
 * This only exists to absorb the discrete jumps a wheel or trackpad emits; it is not meant to be
 * felt. At 8 the backdrop was still drifting roughly half a second after the text had stopped,
 * which reads as the two layers coming apart on a fast flick. At 20 the playhead settles inside a
 * quarter of a second while still averaging over several frames.
 */
const SMOOTHING = 20;

/** A backgrounded tab hands back a huge delta; clamping keeps the first frame from jumping. */
const MAX_FRAME_SECONDS = 1 / 15;

/** Sentinel for "no frame timed yet", so the first delta is zero rather than a jump. */
const UNTIMED = 0;

/** Below this the remaining distance is far under one frame, so snap and stop animating. */
const SETTLED_SECONDS = 0.001;

function pageProgress() {
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  if (scrollable <= 0) return 0;
  return Math.min(1, Math.max(0, window.scrollY / scrollable));
}

/**
 * A full-viewport background video whose playhead is owned by the scroll position.
 *
 * The video is never played. `play()` would fight the scroll for the playhead and would also need
 * an autoplay gesture on some browsers; instead the element stays paused and `currentTime` is
 * driven directly from page progress.
 *
 * The playhead is eased rather than assigned straight from the scroll position, because a wheel or
 * trackpad emits large discrete jumps and seeking to each one reads as a stutter. Reduced-motion
 * visitors get the first frame, held still.
 */
export function ScrollScrubVideo({ className, src }: ScrollScrubVideoProps) {
  const reduceMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;

    video.pause();

    if (reduceMotion) {
      const freeze = () => {
        video.currentTime = 0;
      };
      freeze();
      video.addEventListener("loadedmetadata", freeze);
      return () => video.removeEventListener("loadedmetadata", freeze);
    }

    let current = 0;
    let target = 0;
    let previous = UNTIMED;
    let frame = 0;

    const seek = (seconds: number) => {
      // Assigning before metadata arrives is discarded, so the playhead is applied again on load.
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) video.currentTime = seconds;
    };

    const step = (now: number) => {
      // Timed only against other frame timestamps. A frame timestamp marks the start of its frame,
      // so measuring it against a clock read taken mid-frame can yield a negative delta, which
      // would drive the easing backwards past zero.
      if (previous === UNTIMED) previous = now;
      const elapsed = Math.min(Math.max((now - previous) / 1000, 0), MAX_FRAME_SECONDS);
      previous = now;
      current += (target - current) * (1 - Math.exp(-elapsed * SMOOTHING));
      if (Math.abs(target - current) < SETTLED_SECONDS) {
        current = target;
        frame = 0;
      } else {
        frame = requestAnimationFrame(step);
      }
      seek(current);
    };

    const sync = () => {
      const { duration } = video;
      if (!Number.isFinite(duration) || duration <= 0) return;
      target = pageProgress() * duration;
      if (frame) return;
      previous = UNTIMED;
      frame = requestAnimationFrame(step);
    };

    const settle = () => {
      const { duration } = video;
      if (!Number.isFinite(duration) || duration <= 0) return;
      current = pageProgress() * duration;
      target = current;
      seek(current);
    };

    settle();
    video.addEventListener("loadedmetadata", settle);
    window.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync, { passive: true });

    return () => {
      if (frame) cancelAnimationFrame(frame);
      video.removeEventListener("loadedmetadata", settle);
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [reduceMotion]);

  return (
    <video
      ref={videoRef}
      aria-hidden="true"
      muted
      playsInline
      preload="auto"
      disablePictureInPicture
      className={`${className ?? ""} object-cover`}
    >
      <source src={src} type="video/mp4" />
    </video>
  );
}
