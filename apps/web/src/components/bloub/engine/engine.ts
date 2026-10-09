// Ported from bloub (https://github.com/jeremy-prt/bloub), MIT, Copyright (c) 2026 Jérémy Perret.
// Dexera change: no customizer. The resting body is fixed when the engine is built and there
// is no eye-fit table: upstream needs one for the customizer's narrow shapes, while the
// measured profiles stay close enough to the ball that the eyes fit as they are.
import { type ArcRender, arcRender, type DotRender } from "./decor";
import { type BotExpression, blendExpression } from "./expressions";
import { blinkScale, eyePoses, liveliness } from "./face";
import { clamp, easings, lerp, r2 } from "./math";
import {
  blend,
  capsulePath,
  closedPath,
  type Point,
  radiusAtAngle,
  type Silhouette,
  toPoints,
} from "./shape";
import { type Pose, STATE_BY_ID, type StateDef, type StateId } from "./states";

export interface RenderedEye {
  d: string;
  matrix: string;
  alpha: number;
}

export interface BotFrame {
  bodyPath: string;
  bodyAlpha: number;
  eyes: RenderedEye[];
  dots: DotRender[];
  /** true when the dots pass behind the body (the burst's particles) */
  dotsBehind: boolean;
  arcs: ArcRender[];
  notif: { x: number; y: number; r: number } | null;
  notch: { x: number; y: number; r: number } | null;
}

/**
 * Where the bot looks when something outside drives it, such as the pointer.
 *
 * `yaw` and `pitch` are absolute and replace the pose's own as `mix` rises. The engine does
 * the mixing because only it knows the pose at this instant; a caller compensating for the
 * expression would read its arrival value mid-morph and the eyes would jump.
 *
 * `wander` is what remains of the automatic drift, separately from `mix`: while the pointer
 * moves the drift dies out, but with no pointer the head stays turned and keeps living.
 *
 * `spin` is a turn taken on the way, in degrees, melting to 0 on arrival. The eyes live on a
 * sphere, so a turn takes them behind the ball and back, and -360 lands where 0 does.
 */
export interface Look {
  yaw: number;
  pitch: number;
  mix: number;
  spin: number;
  wander: number;
}

const NO_LOOK: Look = { yaw: 0, pitch: 0, mix: 0, spin: 0, wander: 1 };

const lerpLook = (a: Look, b: Look, t: number): Look => ({
  yaw: lerp(a.yaw, b.yaw, t),
  pitch: lerp(a.pitch, b.pitch, t),
  mix: lerp(a.mix, b.mix, t),
  spin: lerp(a.spin, b.spin, t),
  wander: lerp(a.wander, b.wander, t),
});

const lerpEye = (a: Pose["eyes"][number], b: Pose["eyes"][number], t: number) => ({
  w: lerp(a.w, b.w, t),
  h: lerp(a.h, b.h, t),
  open: lerp(a.open, b.open, t),
  tilt: lerp(a.tilt ?? 0, b.tilt ?? 0, t),
});

/** Interpolates two poses. Decor cross-fades in opacity, not in geometry. */
function blendPose(a: Pose, b: Pose, t: number): Pose {
  const out = 1 - t;
  return {
    sil: blend(a.sil, b.sil, t),
    offX: lerp(a.offX, b.offX, t),
    offY: lerp(a.offY, b.offY, t),
    gaze: {
      yaw: lerp(a.gaze.yaw, b.gaze.yaw, t),
      pitch: lerp(a.gaze.pitch, b.gaze.pitch, t),
      roll: lerp(a.gaze.roll, b.gaze.roll, t),
    },
    split: lerp(a.split, b.split, t),
    eyes: [lerpEye(a.eyes[0], b.eyes[0], t), lerpEye(a.eyes[1], b.eyes[1], t)],
    eyeAlpha: lerp(a.eyeAlpha, b.eyeAlpha, t),
    bodyAlpha: lerp(a.bodyAlpha, b.bodyAlpha, t),
    dots: [
      ...a.dots.map((d) => ({ ...d, opacity: d.opacity * out })),
      ...b.dots.map((d) => ({ ...d, opacity: d.opacity * t })),
    ],
    arcs: [
      ...a.arcs.map((r) => ({ ...r, id: `a${r.id}`, opacity: r.opacity * out })),
      ...b.arcs.map((r) => ({ ...r, id: `b${r.id}`, opacity: r.opacity * t })),
    ],
    // the notification dot belongs to one state, it does not blend
    notif: t < 0.5 ? a.notif : b.notif,
    dotsBehind: t < 0.5 ? a.dotsBehind : b.dotsBehind,
  };
}

/**
 * A clockless engine: `sample(t)` is a pure function of time, so pausing, resuming and
 * jumping to any date give the same image, and rendering is testable without a DOM. External
 * input enters only through dated setters, never through state read during `sample`.
 */
export class BotEngine {
  /** the resting ball's radius, in viewBox units */
  readonly scale: number;

  /** the resting body's radial profile, worn by `baseBody` states; `null` keeps the ball */
  private readonly body: number[] | null;
  private cur: StateId;
  private prev: StateId | null = null;
  /** A frozen starting pose, set only when a state change lands inside a fade. */
  private frozenFrom: Pose | null = null;
  private tCur = 0;
  private tPrev = 0;
  private blinkAt = -10;
  private pts: Point[] = [];
  private expr: BotExpression | null = null;
  private exprPrev: BotExpression | null = null;
  private exprAt = -10;
  private look: Look = NO_LOOK;
  private lookPrev: Look = NO_LOOK;
  private lookAt = -10;
  private lookMorph = 0.24;

  /** duration of an expression change */
  static readonly EXPRESSION_MORPH = 0.45;

  /**
   * How long the gaze takes to catch up with its target. Shorter than an expression change, so
   * tracking looks attentive rather than viscous; the target moves with every pointer event,
   * so this is what gives tracking its inertia.
   */
  static readonly LOOK_MORPH = 0.24;

  constructor(
    scale = 100,
    initial: StateId = "idle",
    expression: BotExpression | null = null,
    body: readonly number[] | null = null,
  ) {
    this.scale = scale;
    this.body = body ? [...body] : null;
    this.cur = initial;
    this.expr = expression;
  }

  get state(): StateId {
    return this.cur;
  }

  /** The resting expression; it glides to the new value instead of jumping. */
  setExpression(expression: BotExpression | null, now = 0) {
    if (expression === this.expr) return;
    // Start from what is on screen, so a change mid-morph does not jump.
    this.exprPrev = this.exprAtTime(now);
    this.expr = expression;
    this.exprAt = now;
  }

  private exprAtTime(now: number): BotExpression | null {
    const to = this.expr;
    const from = this.exprPrev;
    if (!to || !from) return to;
    const k = (now - this.exprAt) / BotEngine.EXPRESSION_MORPH;
    if (k >= 1) return to;
    return blendExpression(from, to, easings.easeOutQuint(clamp(k)));
  }

  /**
   * A new gaze target, or `null` to return to the state's own. It starts from the current
   * value rather than the previous target: it is called on every pointer move, and starting
   * from the old target would step the gaze back before each catch-up.
   *
   * A non-finite target is refused and the last one kept: a NaN set once would propagate to
   * every frame and the bot would never rest again.
   */
  setLook(look: Look | null, now: number, morph = BotEngine.LOOK_MORPH) {
    if (look && !Number.isFinite(look.yaw + look.pitch + look.mix + look.spin + look.wander)) {
      return;
    }
    // A zero morph would divide zero by zero on the frame the target is set.
    if (!(morph > 0)) return;
    this.lookPrev = this.lookAtTime(now);
    this.look = look ?? NO_LOOK;
    this.lookAt = now;
    this.lookMorph = morph;
  }

  private lookAtTime(now: number): Look {
    const k = (now - this.lookAt) / this.lookMorph;
    if (k >= 1) return this.look;
    return lerpLook(this.lookPrev, this.look, easings.easeOutQuint(clamp(k)));
  }

  private posed(def: StateDef, t: number, expr: BotExpression | null): Pose {
    let pose = def.pose(t);
    // Keeps the pose (rotation, offset, squash) and swaps only the profile.
    if (def.baseBody && this.body) pose = { ...pose, sil: { ...pose.sil, radii: this.body } };
    if (def.baseFace && expr)
      pose = { ...pose, gaze: expr.gaze, split: expr.split, eyes: expr.eyes };
    return pose;
  }

  /** Starts over on `id` with no previous state, like a fresh engine. */
  reset(id: StateId, now: number) {
    this.cur = id;
    this.prev = null;
    this.frozenFrom = null;
    this.tCur = now;
    this.tPrev = now;
    this.blinkAt = -10;
  }

  /** Where the current fade starts: the frozen pose, or the state left, still animating. */
  private origin(now: number, expr: BotExpression | null): Pose | null {
    if (this.frozenFrom) return this.frozenFrom;
    if (!this.prev) return null;
    const prevDef = STATE_BY_ID.get(this.prev)!;
    return this.posed(prevDef, Math.max(0, now - this.tPrev), expr);
  }

  /** The composite pose at `now`, fade included: what `setState` freezes. */
  private composedPose(now: number): Pose {
    const def = STATE_BY_ID.get(this.cur)!;
    const expr = this.exprAtTime(now);
    const pose = this.posed(def, Math.max(0, now - this.tCur), expr);
    const since = now - this.tCur;
    if (since >= def.morph) return pose;
    const from = this.origin(now, expr);
    if (!from) return pose;
    return blendPose(from, pose, easings.easeOutQuint(clamp(since / def.morph)));
  }

  /**
   * A dated state change. A change landing inside a fade blends from the frozen composite
   * pose, so it is continuous however many changes are chained. Only then: freezing on every
   * change would stop the outgoing state's own animation for the whole fade.
   */
  setState(id: StateId, now: number) {
    if (id === this.cur) return;
    const morph = STATE_BY_ID.get(this.cur)!.morph;
    const midFade = this.prev !== null && now - this.tCur < morph;
    this.frozenFrom = midFade ? this.composedPose(now) : null;
    this.prev = this.cur;
    this.tPrev = this.tCur;
    this.cur = id;
    this.tCur = now;
    // In the video every change of shape is hidden by a blink.
    if (STATE_BY_ID.get(id)?.blinkIn) this.blinkAt = now;
  }

  sample(now: number): BotFrame {
    const R = this.scale;
    const def = STATE_BY_ID.get(this.cur)!;
    const expr = this.exprAtTime(now);
    let pose = this.posed(def, Math.max(0, now - this.tCur), expr);

    // The previous state is never purged: forgetting it would make the engine non-replayable.
    const since = now - this.tCur;
    const from = since < def.morph ? this.origin(now, expr) : null;
    if (from) {
      // Bounded: re-reading a date before the change would extrapolate the ease-out.
      pose = blendPose(from, pose, easings.easeOutQuint(clamp(since / def.morph)));
    }

    const alive = pose.eyeAlpha > 0.01;
    const look = this.lookAtTime(now);
    const life = liveliness(now, { wander: alive ? look.wander : 0, blink: alive });

    const gaze = {
      // The targets replace the pose's aim and the spin melts on the way. The drift is added
      // after the mix, so it survives a turned head with no pointer.
      yaw: lerp(pose.gaze.yaw, look.yaw, look.mix) + life.dYaw - look.spin,
      pitch: lerp(pose.gaze.pitch, look.pitch, look.mix) + life.dPitch,
      // the roll follows nothing: rolling with the pointer would tip the whole face
      roll: pose.gaze.roll + life.dRoll,
    };

    // a blink forced by the state change, on top of the schedule
    const forced = clamp((now - this.blinkAt) / 0.2);
    const forcedLid = forced < 1 ? Math.abs(forced * 2 - 1) : 1;
    const lid = Math.min(life.lid, forcedLid);

    const offX = pose.offX + life.driftX;
    const offY = pose.offY + life.driftY;

    const sil: Silhouette = {
      ...pose.sil,
      cx: pose.sil.cx + offX,
      cy: pose.sil.cy + offY,
      sy: pose.sil.sy * life.breath,
    };
    const bodyPath = closedPath(toPoints(sil, R, this.pts));

    // The eyes live on a unit sphere; on a silhouette that is not a circle they are pulled in
    // to the real radius in their direction, or they spill over and the mask cuts them.
    const bodyRadius = (x: number, y: number) =>
      radiusAtAngle(pose.sil.radii, Math.atan2(y, x) - pose.sil.rot);

    const eyes: RenderedEye[] = [];
    if (pose.eyeAlpha > 0.01) {
      const poses = eyePoses(gaze, R, pose.split);
      for (let i = 0; i < 2; i++) {
        const e = poses[i]!;
        if (e.depth <= 0.02) continue;
        const cfg = pose.eyes[i]!;
        const fit = bodyRadius(e.x, e.y);
        // The eye's own tilt composes with the tangent frame, allowing mirrored tilts.
        const phi = ((cfg.tilt ?? 0) * Math.PI) / 180;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        const ax = e.a * cp + e.c * sp;
        const ay = e.b * cp + e.d * sp;
        const cx2 = -e.a * sp + e.c * cp;
        const cy2 = -e.b * sp + e.d * cp;
        // The blink comes last: a vertical squash on screen, not along the capsule.
        const k = blinkScale(Math.min(lid, cfg.open));
        eyes.push({
          d: capsulePath(cfg.w * R, cfg.h * R),
          matrix: `matrix(${r2(ax)},${r2(ay * k)},${r2(cx2)},${r2(cy2 * k)},${r2(e.x * fit + offX * R)},${r2(e.y * fit + offY * R)})`,
          alpha: pose.eyeAlpha * clamp(e.depth / 0.12),
        });
      }
    }

    const dots = pose.dots
      .filter((p) => p.opacity > 0.01 && p.r > 0.0005)
      .map((p) => ({ ...p, x: (p.x + offX) * R, y: (p.y + offY) * R, r: p.r * R }));

    // the notification dot sits on the outline, so it follows the shape too
    const nFit = pose.notif ? bodyRadius(pose.notif.x, pose.notif.y) : 1;
    const nx = pose.notif ? (pose.notif.x * nFit + offX) * R : 0;
    const ny = pose.notif ? (pose.notif.y * nFit + offY) * R : 0;
    const notif = pose.notif ? { x: nx, y: ny, r: pose.notif.r * R } : null;
    const notch = pose.notif ? { x: nx, y: ny, r: pose.notif.notch * R } : null;

    return {
      bodyPath,
      bodyAlpha: pose.bodyAlpha,
      eyes,
      dots,
      dotsBehind: pose.dotsBehind,
      arcs: pose.arcs
        .filter((a) => a.opacity > 0.01)
        .map((a) => arcRender(a.seed, a.t, R, a.id, a.opacity)),
      notif,
      notch,
    };
  }
}
