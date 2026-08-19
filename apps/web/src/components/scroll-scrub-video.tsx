import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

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
  poster,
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

  const scrubbable = !reduceMotion;
  const shared = `${className ?? ""} object-cover`;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !scrubbable) return undefined;

    // A never-played element leaves its decoder cold, and mobile Safari then paints nothing at a
    // seeked position. One play immediately followed by pause warms it without the video ever
    // running: muted playback needs no gesture, and a touch is the fallback when it is refused.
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
    unlock();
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
    // wideEnough is a dependency because changing it remounts the element for the other source;
    // without it the listeners would stay bound to the element that was just replaced.
  }, [scrubbable, wideEnough]);

  if (reduceMotion) {
    return <img src={still} alt="" aria-hidden="true" className={shared} />;
  }

  return (
    <video
      // Remounting on a width change is what makes the browser pick up the other source.
      key={wideEnough ? "wide" : "compact"}
      ref={videoRef}
      aria-hidden="true"
      muted
      playsInline
      preload="auto"
      poster={wideEnough ? poster : compactPoster}
      disablePictureInPicture
      className={shared}
    >
      <source src={wideEnough ? src : compactSrc} type="video/mp4" />
    </video>
  );
}
