// Dexera addition to the bloub port: gives a resting avatar something to do.
"use client";

import { useEffect, useState } from "react";
import type { ExpressionId } from "./engine/expressions";
import type { StateId } from "./engine/states";

export type PlayfulAct = { state: StateId; expression?: ExpressionId; seconds: number };

/**
 * What a resting avatar does now and then. Each act lasts at least its state's own animation,
 * so a "!" or a burst resolves before the avatar returns to rest.
 */
export const ACTS: readonly PlayfulAct[] = [
  { state: "wink", seconds: 1.6 },
  { state: "wide", seconds: 1.8 },
  { state: "swirl", seconds: 1.3 },
  { state: "burst", seconds: 2.6 },
  { state: "comet", seconds: 2.4 },
  { state: "orbit", seconds: 3.4 },
  { state: "notify", seconds: 2.2 },
  { state: "idle", expression: "happy", seconds: 2.4 },
  { state: "idle", expression: "curious", seconds: 2.6 },
  { state: "idle", expression: "proud", seconds: 2.2 },
  { state: "idle", expression: "laughing", seconds: 2 },
];

/** Seconds of plain rest between two acts. */
const REST_MIN = 4;
const REST_MAX = 9;

/** Picks an act other than `previous`, so the same one never plays twice in a row. */
export function nextAct(previous: PlayfulAct | null, random: () => number = Math.random) {
  const choices = ACTS.filter((act) => act !== previous);
  return choices[Math.floor(random() * choices.length)] ?? ACTS[0]!;
}

/**
 * While `active`, rests a few seconds, plays a random act, and starts over. Returns the act
 * playing now, or `null` while resting.
 */
export function usePlayful(active: boolean): PlayfulAct | null {
  const [act, setAct] = useState<PlayfulAct | null>(null);

  useEffect(() => {
    if (!active) {
      setAct(null);
      return;
    }
    let timer = 0;
    let previous: PlayfulAct | null = null;
    const rest = () => {
      setAct(null);
      const seconds = REST_MIN + Math.random() * (REST_MAX - REST_MIN);
      timer = window.setTimeout(play, seconds * 1000);
    };
    const play = () => {
      previous = nextAct(previous);
      setAct(previous);
      timer = window.setTimeout(rest, previous.seconds * 1000);
    };
    rest();
    return () => window.clearTimeout(timer);
  }, [active]);

  return act;
}
