// Ported from bloub (https://github.com/jeremy-prt/bloub), MIT, Copyright (c) 2026 Jérémy Perret.
// Dexera change: the engine no longer picks colors. Upstream paints the rings with a full hue
// wheel and the notification dot in a measured blue; here the renderer colors them from theme
// tokens, so the avatar stays in the assistant's blue and cyan.
import { clamp, createRng, r2, TAU } from "./math";

export interface DotRender {
  x: number;
  y: number;
  r: number;
  opacity: number;
  /** Depth haze: 0 fades into the background, 1 is the full body color. */
  depth?: number;
  /** A non-circular shape in ball radii, centred on the origin; `r` is then unused. */
  d?: string;
  /** rotation applied to `d`, degrees */
  rot?: number;
}

/** What a state declares: arc geometry in ball radii. Only the engine knows the viewBox. */
export interface ArcSpec {
  id: string;
  seed: ArcSeed;
  t: number;
  opacity: number;
}

export interface ArcRender {
  id: string;
  /** the part in front of the body */
  front: string;
  /** the part behind the body, drawn first so the silhouette hides it */
  back: string;
  width: number;
  opacity: number;
  /** the gradient axis along the trace */
  grad: { x1: number; y1: number; x2: number; y2: number };
}

/** A tilted circle in 3D, seen in orthographic projection. */
export interface ArcSeed {
  /** semi-major axis, in ball radii */
  a: number;
  /** flattening b/a: measured at most 0.45, the orbit planes are seen edge on */
  k: number;
  /** screen tilt of the major axis, radians */
  tilt: number;
  /** turns per second */
  speed: number;
  phase: number;
  /** fraction of the turn actually drawn */
  sweep: number;
  width: number;
  cx: number;
  cy: number;
}

/**
 * Projects a tilted 3D circle. Its z splits the arc in two: the back half is drawn before the
 * body, which hides it. That real depth sort is what makes the rings read as orbits.
 */
export function arcRender(
  seed: ArcSeed,
  t: number,
  scale: number,
  id: string,
  opacity = 1,
): ArcRender {
  const spin = seed.phase + t * seed.speed * TAU;
  const cu = Math.cos(seed.tilt);
  const su = Math.sin(seed.tilt);
  const kz = Math.sqrt(Math.max(0, 1 - seed.k * seed.k));

  const N = 64;
  const span = seed.sweep * TAU;
  let front = "";
  let back = "";
  let prev: boolean | null = null;

  for (let i = 0; i <= N; i++) {
    const th = spin + (i / N) * span;
    const ct = Math.cos(th);
    const st = Math.sin(th);
    const x = seed.a * (ct * cu + st * -su * seed.k) + seed.cx;
    const y = seed.a * (ct * su + st * cu * seed.k) + seed.cy;
    const z = seed.a * st * kz;

    const behind = z < 0;
    const sx = r2(x * scale);
    const sy = r2(y * scale);
    const cmd = behind !== prev ? "M" : "L";
    if (behind) back += `${cmd}${sx} ${sy}`;
    else front += `${cmd}${sx} ${sy}`;
    prev = behind;
  }

  const gx = Math.cos(seed.tilt) * seed.a * scale;
  const gy = Math.sin(seed.tilt) * seed.a * scale;
  return {
    id,
    front,
    back,
    width: seed.width * scale,
    opacity,
    grad: {
      x1: r2(seed.cx * scale - gx),
      y1: r2(seed.cy * scale - gy),
      x2: r2(seed.cx * scale + gx),
      y2: r2(seed.cy * scale + gy),
    },
  };
}

const RING_RNG = createRng(0xa11ce);

/** Six rings, semi-major axis 1.30 to 1.40, flattening at most 0.45, about 3.3 turns a second. */
export const RINGS: ArcSeed[] = Array.from({ length: 6 }, (_, i) => {
  const seed = {
    a: 1.3 + RING_RNG() * 0.1,
    k: 0.05 + RING_RNG() * 0.4,
    tilt: (i / 6) * Math.PI + RING_RNG() * 0.5,
    speed: 3 + RING_RNG() * 0.7,
    phase: RING_RNG() * TAU,
    sweep: 0.6 + RING_RNG() * 0.25,
  };
  // Upstream draws a hue and hue span here; keep the generator's sequence identical.
  RING_RNG();
  RING_RNG();
  return { ...seed, width: 0.05 + RING_RNG() * 0.012, cx: 0, cy: 0.1 };
});

/** Nested arcs that sweep across the triangle, seen almost edge on. */
export const SWOOSH: ArcSeed[] = Array.from({ length: 4 }, (_, i) => ({
  a: 0.78 + i * 0.2,
  k: 0.05 + i * 0.02,
  tilt: -0.62 + i * 0.05,
  speed: 0.3,
  phase: 0.06 * i,
  sweep: 0.4,
  width: 0.05,
  cx: 0,
  cy: -0.12,
}));

/** Measured x: -0.557, -0.013 and +0.532, at y = 0. */
export const DOT_X = [-0.557, -0.013, 0.532] as const;
export const DOT_R = 0.165;
export const DOT_PEAK = 1.25;

const P_RNG = createRng(0xbeef);

/** Five particles, one every 0.2 seconds, each living 0.55 seconds. */
const PARTICLES = Array.from({ length: 5 }, (_, i) => ({
  birth: i * 0.2,
  angle: P_RNG() * TAU,
  rho: 0.58 + P_RNG() * 0.18,
}));

/** Particles spiral into the core while growing, and pass behind it where they are swallowed. */
export function particles(t: number, scale: number): DotRender[] {
  const out: DotRender[] = [];
  for (const p of PARTICLES) {
    const u = t - p.birth;
    if (u < 0 || u > 0.62) continue;
    const rho = p.rho * 0.75 ** (u * 10);
    const a = p.angle + (u * 100 * Math.PI) / 180;
    out.push({
      x: Math.cos(a) * rho * scale,
      y: Math.sin(a) * rho * scale,
      r: (0.04 + 0.028 * clamp(u / 0.55)) * scale,
      depth: clamp(1 - rho / 0.8),
      opacity: clamp(u / 0.06) * clamp((0.62 - u) / 0.08),
    });
  }
  return out;
}

const COMET_RNG = createRng(0xc0e7);

/** The comet's dot stays put and its trail orbits it: four ribbons, about 210 degrees a second. */
export const COMET_RIBBONS: ArcSeed[] = Array.from({ length: 4 }, (_, i) => {
  const d = i - 1.5;
  const phase = -i * 0.045 + COMET_RNG() * 0.012;
  // Upstream draws a hue here; keep the generator's sequence identical.
  COMET_RNG();
  return {
    a: 0.85 * (1 + d * 0.03),
    k: (0.15 / 0.85) * (1 + d * 0.16),
    tilt: (34 * Math.PI) / 180 + d * 0.035,
    speed: 210 / 360,
    phase,
    sweep: 0.34,
    width: 0.095,
    cx: 0,
    cy: 0,
  };
});

/** Radius of the comet's dot, measured at 0.129. */
export const COMET_DOT = 0.129;

/** The notification dot sits exactly on the circumference, at -42 degrees. */
export const NOTIF_ANGLE = -42;
export const NOTIF_DIST = 1.003;
/** Resting radius; the pop peaks 14 percent above. */
export const NOTIF_R = 0.15;
export const NOTIF_POP = 1.14;
/** The notch is a disc concentric with the dot, cut out of the body. */
export const NOTIF_MARGIN = 0.054;
