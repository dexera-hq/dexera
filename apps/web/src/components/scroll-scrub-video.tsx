import { useEffect, useRef, useSyncExternalStore } from "react";

import { usePrefersReducedMotion } from "@/lib/reduced-motion";

type ScrollScrubVideoProps = {
  className?: string;
  src: string;
  compactSrc: string;
  compactPoster: string;
  poster: string;
  still: string;
};

const SCRUB_MIN_WIDTH = 1024;
const SMOOTHING = 20;
const MAX_FRAME_SECONDS = 1 / 15;
const UNTIMED = 0;
const SETTLED_SECONDS = 0.001;
const SCRUB_MEDIA_QUERY = `(min-width: ${SCRUB_MIN_WIDTH}px)`;

function scrubMediaSnapshot() {
  return window.matchMedia?.(SCRUB_MEDIA_QUERY).matches ?? null;
}

function subscribeToScrubMedia(onStoreChange: () => void) {
  const query = window.matchMedia?.(SCRUB_MEDIA_QUERY);
  if (!query) return () => undefined;
  query.addEventListener("change", onStoreChange);
  return () => query.removeEventListener("change", onStoreChange);
}

function pageProgress() {
  const scrollable = document.documentElement.scrollHeight - window.innerHeight;
  if (scrollable <= 0) return 0;
  return Math.min(1, Math.max(0, window.scrollY / scrollable));
}

function ResponsiveStill({
  className,
  compactSrc,
  src,
}: {
  className: string | undefined;
  compactSrc: string;
  src: string;
}) {
  return (
    <picture className={className}>
      <source media={`(min-width: ${SCRUB_MIN_WIDTH}px)`} srcSet={src} />
      <img src={compactSrc} alt="" className="size-full object-cover" />
    </picture>
  );
}

export function ScrollScrubVideo({
  className,
  src,
  compactSrc,
  compactPoster,
  poster,
  still,
}: ScrollScrubVideoProps) {
  const reduceMotion = usePrefersReducedMotion();
  const videoRef = useRef<HTMLVideoElement>(null);
  const wideEnough = useSyncExternalStore(subscribeToScrubMedia, scrubMediaSnapshot, () => null);

  const scrubbable = !reduceMotion && wideEnough !== null;
  const shared = `${className ?? ""} object-cover`;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !scrubbable) return undefined;

    let released = false;
    const unlock = () => {
      if (released) return;
      released = true;
      const started = video.play();
      const settle = () => video.pause();
      if (started)
        started.then(settle, () => {
          released = false;
        });
      else settle();
    };
    window.addEventListener("touchstart", unlock, { passive: true, once: true });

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
      unlock();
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
      window.removeEventListener("touchstart", unlock);
      if (frame) cancelAnimationFrame(frame);
      video.removeEventListener("loadedmetadata", settle);
      window.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
    };
  }, [scrubbable, wideEnough]);

  if (reduceMotion) {
    return <ResponsiveStill className={className} compactSrc={compactPoster} src={still} />;
  }

  if (wideEnough === null) {
    return <ResponsiveStill className={className} compactSrc={compactPoster} src={poster} />;
  }

  return (
    <video
      key={wideEnough ? "wide" : "compact"}
      ref={videoRef}
      aria-hidden="true"
      muted
      playsInline
      preload="metadata"
      src={wideEnough ? src : compactSrc}
      poster={wideEnough ? poster : compactPoster}
      disablePictureInPicture
      className={shared}
    />
  );
}
