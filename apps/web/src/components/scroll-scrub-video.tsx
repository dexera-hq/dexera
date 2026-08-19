import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

type ScrollScrubVideoProps = {
  className?: string;
  src: string;
  compactSrc: string;
  compactPoster: string;
  still: string;
};

const SCRUB_MIN_WIDTH = 1024;
const SMOOTHING = 20;
const MAX_FRAME_SECONDS = 1 / 15;
const UNTIMED = 0;
const SETTLED_SECONDS = 0.001;

function pageProgress() {
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  if (scrollable <= 0) return 0;
  return Math.min(1, Math.max(0, window.scrollY / scrollable));
}

export function ScrollScrubVideo({
  className,
  src,
  compactSrc,
  compactPoster,
  still,
}: ScrollScrubVideoProps) {
  const reduceMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [wideEnough, setWideEnough] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(`(min-width: ${SCRUB_MIN_WIDTH}px)`);
    const sync = () => setWideEnough(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  const scrubbable = wideEnough && !reduceMotion;
  const shared = `${className ?? ""} object-cover`;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !scrubbable) return undefined;

    video.pause();

    let current = 0;
    let target = 0;
    let previous = UNTIMED;
    let frame = 0;

    const seek = (seconds: number) => {
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) video.currentTime = seconds;
    };

    const step = (now: number) => {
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
  }, [scrubbable]);

  if (reduceMotion) {
    return <img src={still} alt="" aria-hidden="true" className={shared} />;
  }

  // Scrubbing needs a paused element the page seeks through, which mobile Safari does not reliably
  // paint. Looping playback is the one form of inline video it does honour, so a phone keeps the
  // motion and gets a portrait cut framed for it rather than a quarter of a landscape frame.
  if (!wideEnough) {
    return (
      <video
        key="compact"
        aria-hidden="true"
        autoPlay
        loop
        muted
        playsInline
        preload="metadata"
        poster={compactPoster}
        disablePictureInPicture
        className={shared}
      >
        <source src={compactSrc} type="video/mp4" />
      </video>
    );
  }

  return (
    <video
      key="scrub"
      ref={videoRef}
      aria-hidden="true"
      muted
      playsInline
      preload="auto"
      disablePictureInPicture
      className={shared}
    >
      <source src={src} type="video/mp4" />
    </video>
  );
}
