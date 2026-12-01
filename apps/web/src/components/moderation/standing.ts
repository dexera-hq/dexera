import type {
  PlatformActionRequest,
  PlatformPerson,
  RoomAction,
  RoomActionRequest,
  RoomPerson,
} from "@dexera/api-client";
import { DAY_MS, MINUTE_MS } from "../../lib/time";

/** How serious a stop of a dial, or what it does, is. It colors both. */
export type Tone = "neutral" | "warning" | "danger";

/** One stop of a standing dial: where someone stands, or could. */
export type Stop = {
  key: string;
  /** Beside the dial and spoken. */
  name: string;
  /** Under its track. */
  mark: string;
  tone: Tone;
};

/** A reason as a request carries it: nothing when none was given. */
export const because = (reason: string) => (reason.trim() ? { reason: reason.trim() } : {});

/** The first stop, from the shortest, that covers what is `left`; the longest when none does. */
const covering = <T>(stops: readonly T[], length: (stop: T) => number, left: number) =>
  stops.find((stop) => length(stop) >= left) ?? stops.at(-1);

/** How long a timeout lasts. */
export const TIME_OUTS = [
  { minutes: 5, name: "5 minutes", mark: "5m" },
  { minutes: 60, name: "1 hour", mark: "1h" },
  { minutes: 1_440, name: "1 day", mark: "1d" },
  { minutes: 10_080, name: "1 week", mark: "1w" },
  { minutes: 40_320, name: "4 weeks", mark: "4w" },
] as const;

/** A stop of the room's dial, with what reaching it takes. */
export type RoomStop = Stop & {
  action: RoomAction;
  request: (reason: string) => RoomActionRequest;
};

const timeOutStop = ({ minutes, name, mark }: (typeof TIME_OUTS)[number]): RoomStop => ({
  key: String(minutes),
  name,
  mark,
  tone: "warning",
  action: "time_out",
  request: (reason) => ({ action: "time_out", minutes, ...because(reason) }),
});

/**
 * Where someone stands in a room, as one scale from taking part to banned, and where the viewer may
 * move them. A stop the viewer may not choose is left out, and the current one always stays.
 */
export function roomStops(person: RoomPerson, now: number): { stops: RoomStop[]; current: number } {
  const may = new Set(person.actions);
  const left = (person.timed_out_until_ms ?? 0) - now;
  const timed =
    left > 0 ? covering(TIME_OUTS, ({ minutes }) => minutes * MINUTE_MS, left) : undefined;
  const at = person.shut_out ?? (timed ? String(timed.minutes) : "clear");
  const lift = person.shut_out ? "readmit" : "end_time_out";
  const all: RoomStop[] = [
    {
      key: "clear",
      name: "Taking part",
      mark: "None",
      tone: "neutral",
      action: lift,
      request: () => ({ action: lift }),
    },
    ...TIME_OUTS.map(timeOutStop),
    {
      key: "removed",
      name: "Removed",
      mark: "Out",
      tone: "danger",
      action: "remove",
      request: (reason) => ({ action: "remove", ...because(reason) }),
    },
    {
      key: "banned",
      name: "Banned",
      mark: "Ban",
      tone: "danger",
      action: "ban",
      request: (reason) => ({ action: "ban", ...because(reason) }),
    },
  ];
  const stops = all.filter((stop) => stop.key === at || may.has(stop.action));
  return { stops, current: stops.findIndex((stop) => stop.key === at) };
}

/** A stop of the platform's dial. A suspension without `days` has no end. */
export type SuspensionStop = Stop & { days?: number };

/** Where someone stands in all of chat: first taking part, last suspended without an end. */
export const SUSPENSION_STOPS: readonly [SuspensionStop, ...SuspensionStop[]] = [
  { key: "clear", name: "Taking part", mark: "None", tone: "neutral" },
  { key: "1", days: 1, name: "1 day", mark: "1d", tone: "warning" },
  { key: "7", days: 7, name: "1 week", mark: "1w", tone: "warning" },
  { key: "30", days: 30, name: "30 days", mark: "30d", tone: "warning" },
  { key: "365", days: 365, name: "1 year", mark: "1y", tone: "danger" },
  { key: "none", name: "No end", mark: "No end", tone: "danger" },
];

/** The stop at `at`; taking part for what is none. */
export const suspensionStop = (at: number): SuspensionStop =>
  SUSPENSION_STOPS[at] ?? SUSPENSION_STOPS[0];

/** Where on the dial someone stands now. */
export function suspendedAt(
  { suspended, suspended_until_ms }: Pick<PlatformPerson, "suspended" | "suspended_until_ms">,
  now: number,
): number {
  if (!suspended) return 0;
  if (suspended_until_ms == null) return SUSPENSION_STOPS.length - 1;
  const ending = SUSPENSION_STOPS.filter(({ days }) => days !== undefined);
  const stop = covering(ending, ({ days = 0 }) => days * DAY_MS, suspended_until_ms - now);
  return stop ? SUSPENSION_STOPS.indexOf(stop) : 0;
}

/** What suspending someone to a stop asks. */
export const suspending = ({ days }: SuspensionStop, reason: string): PlatformActionRequest => ({
  action: "suspend",
  ...(days === undefined ? {} : { days }),
  ...because(reason),
});
