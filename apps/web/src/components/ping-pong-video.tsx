import { useReducedMotion } from "motion/react";
import { useRef, useState } from "react";

type Direction = "forward" | "reverse";

type PingPongVideoProps = {
  className?: string;
  forwardSrc: string;
  poster: string;
  reverseSrc: string;
};

export function PingPongVideo({ className, forwardSrc, poster, reverseSrc }: PingPongVideoProps) {
  const reduceMotion = useReducedMotion();
  const forwardRef = useRef<HTMLVideoElement>(null);
  const reverseRef = useRef<HTMLVideoElement>(null);
  const [direction, setDirection] = useState<Direction>("forward");
  const [forwardReady, setForwardReady] = useState(false);
  const [reverseReady, setReverseReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const ready = forwardReady && reverseReady;

  function play(direction: Direction) {
    const video = direction === "forward" ? forwardRef.current : reverseRef.current;
    if (!video) return;

    video.currentTime = 0;
    setDirection(direction);
    video.play()?.catch(() => setFailed(true));
  }

  if (reduceMotion || failed) return null;

  const videoClass = "absolute inset-0 size-full object-cover";

  return (
    <div
      aria-hidden="true"
      className={`${className ?? ""} transition-opacity duration-1000 ${ready ? "opacity-100" : "opacity-0"}`}
    >
      <video
        ref={forwardRef}
        autoPlay
        muted
        playsInline
        preload="auto"
        poster={poster}
        onCanPlay={() => setForwardReady(true)}
        onEnded={() => play("reverse")}
        onError={() => setFailed(true)}
        className={`${videoClass} ${direction === "forward" ? "opacity-100" : "opacity-0"}`}
      >
        <source src={forwardSrc} type="video/mp4" />
      </video>
      <video
        ref={reverseRef}
        muted
        playsInline
        preload="auto"
        poster={poster}
        onCanPlay={() => setReverseReady(true)}
        onEnded={() => play("forward")}
        onError={() => setFailed(true)}
        className={`${videoClass} ${direction === "reverse" ? "opacity-100" : "opacity-0"}`}
      >
        <source src={reverseSrc} type="video/mp4" />
      </video>
    </div>
  );
}
