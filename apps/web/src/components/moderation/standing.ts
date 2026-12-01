import type { RoomAction, RoomPerson } from "@dexera/api-client";
import { MINUTE_MS } from "@/lib/time";
import { SUSPENSIONS, TIME_OUTS } from "./copy";

/** How serious a stop of the dial is, which colors it. */
export type Tone = "calm" | "warning" | "danger";

/** One stop of a standing dial: where someone stands, or could. */
export type Stop = {
  key: string;
  /** Beside the dial and spoken. */
  name: string;
  /** Under its track. */
  mark: string;
  tone: Tone;
};

/** A stop of the room's dial, with what reaching it takes. */
export type RoomStop = Stop & { action: RoomAction; minutes?: number };

const MARKS: Record<string, string> = {
  "5": "5m",
  "60": "1h",
  "1440": "1d",
  "10080": "1w",
  "40320": "4w",
};

/**
 * Where someone stands in a room, as one scale from taking part to banned, and where the viewer may
 * move them. A stop the viewer may not choose is left out, and the current one always stays.
 */
export function roomStops(person: RoomPerson, now: number): { stops: RoomStop[]; current: number } {
  const may = new Set(person.actions);
  const left = (person.timed_out_until_ms ?? 0) - now;
  // What is left of a timeout sits at the shortest stop that covers it.
  const timed =
    left > 0
      ? (TIME_OUTS.find(({ value }) => Number(value) * MINUTE_MS >= left) ?? TIME_OUTS[4]).value
      : null;
  const at = person.shut_out ?? timed ?? "clear";
  const lift: RoomAction = person.shut_out ? "readmit" : "end_time_out";
  const all: RoomStop[] = [
    { key: "clear", name: "Taking part", mark: "None", tone: "calm", action: lift },
    ...TIME_OUTS.map(({ value, label }) => ({
      key: value,
      name: label,
      mark: MARKS[value] ?? label,
      tone: "warning" as const,
      action: "time_out" as const,
      minutes: Number(value),
    })),
    { key: "removed", name: "Removed", mark: "Out", tone: "danger", action: "remove" },
    { key: "banned", name: "Banned", mark: "Ban", tone: "danger", action: "ban" },
  ];
  const stops = all.filter((stop) => stop.key === at || may.has(stop.action));
  return { stops, current: stops.findIndex((stop) => stop.key === at) };
}

/** A stop of the platform's dial; without `days` a suspension has no end. */
export type SuspensionStop = Stop & { days?: number };

/** Where someone stands in all of chat. */
export const SUSPENSION_STOPS: readonly SuspensionStop[] = [
  { key: "clear", name: "Taking part", mark: "None", tone: "calm" },
  ...SUSPENSIONS.map(({ value, label }) => ({
    key: value,
    name: label,
    mark: { "1": "1d", "7": "1w", "30": "30d", "365": "1y", none: "No end" }[value],
    tone: value === "none" || value === "365" ? ("danger" as const) : ("warning" as const),
    ...(value === "none" ? {} : { days: Number(value) }),
  })),
];
