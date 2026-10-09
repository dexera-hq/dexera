// Ported from bloub (https://github.com/jeremy-prt/bloub), MIT, Copyright (c) 2026 Jérémy Perret.
// Dexera change: the head faces the pointer straight on (upstream turns it 26 degrees towards
// a side panel), and the arrival turn is optional.
import type { Look } from "./engine";
import { clamp, easings } from "./math";

/**
 * Head angles while tracking, in degrees. Chosen: wide enough to stand out from the resting
 * drift, restrained enough that no eye goes behind the sphere's limb.
 */
export const YAW_MAX = 16;
export const PITCH_MAX = 13;

/** The height the gaze holds with the pointer level with the bot: slightly above the equator. */
export const PITCH = 10;

/** A full turn taken on the way in: the eyes go round the back of the ball, then land. */
export const SPIN = 360;

/** How long the arrival turn takes, in seconds. */
export const TURN_TIME = 1.1;

export interface Aim {
  /** horizontal offset of the pointer from the bot's centre, -1 to 1, right positive */
  nx: number;
  /** vertical offset, -1 to 1, screen direction (down positive) */
  ny: number;
  /** arrival progress, 0 to 1: how much the target commands the pose */
  arrival: number;
  /** false when no pointer is known: the head stays turned but drifts again */
  pointer: boolean;
}

/** The look for a pointer. Pure, so the two easily confused signs are tested without a DOM. */
export function lookTarget({ nx, ny, arrival, pointer }: Aim): Look {
  return {
    yaw: clamp(nx, -1, 1) * YAW_MAX,
    // positive pitch looks up, while screen y grows downwards
    pitch: PITCH - clamp(ny, -1, 1) * PITCH_MAX,
    mix: arrival,
    spin: SPIN * (1 - arrival),
    wander: pointer ? 0 : 1,
  };
}

/** Arrival progress after `elapsed` seconds. */
export const arrivalAt = (elapsed: number) => easings.easeOutQuint(clamp(elapsed / TURN_TIME));
