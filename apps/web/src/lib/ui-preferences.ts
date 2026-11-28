/**
 * Interface preferences kept in a plain cookie so the server renders the same layout the
 * browser will. They hold no personal data.
 */
import { isOneOf, type NotificationKind } from "@dexera/api-client";
import { keysOf, recordOf } from "./records";
import { type Scale, snap } from "./scale";

export const SIDEBAR_COOKIE = "dexera_sidebar";
export const SIDEBAR_COLLAPSED = "collapsed";

export function rememberSidebar(collapsed: boolean) {
  document.cookie = `${SIDEBAR_COOKIE}=${collapsed ? SIDEBAR_COLLAPSED : "expanded"}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

/** The control center's settings: which notifications reach the person, and when. */
export const CONTROLS_COOKIE = "dexera_controls";

/** Every kind of notification, each of which can be turned off, in the cookie's order.
 *  `Controls.kinds` needs each, so a new kind fails to compile until it is listed here. */
export const NOTIFICATION_KINDS = [
  "alert",
  "mention",
  "delisting",
] as const satisfies readonly NotificationKind[];

/** Alert chime loudness in percent. */
export const VOLUME = { min: 0, max: 100, step: 1, default: 60 } as const satisfies Scale & {
  default: number;
};
/** A Focus session's length in minutes, as the dial sets it. */
export const FOCUS_MINUTES = { min: 5, max: 120, step: 5 } as const satisfies Scale;

/** Focus presets: what the session is for and how long it usually runs. */
export const FOCUS_PRESETS = {
  session: { label: "Session", minutes: 90 },
  backtest: { label: "Backtest", minutes: 45 },
  research: { label: "Research", minutes: 60 },
} as const;
export type FocusPreset = keyof typeof FOCUS_PRESETS;
export const FOCUS_PRESET_IDS = keysOf(FOCUS_PRESETS);
/** The preset the Focus tile starts. */
export const DEFAULT_FOCUS_PRESET: FocusPreset = "session";

export type Controls = {
  /** A Focus session hides every notification, badges included, until a time (ms). */
  focus: { preset: FocusPreset; until: number } | null;
  /** Off pauses toasts and the chime until turned back on; badges and the center still count. */
  notifications: boolean;
  /** Kinds turned off show nowhere: no toast, chime, badge or notification center entry. */
  kinds: Record<NotificationKind, boolean>;
  /** Streaming blurs private details (`data-sensitive`) and keeps them out of toasts. */
  streaming: boolean;
  volume: number;
  /** Deafened silences the chime and keeps the volume for when it is undone. */
  deafened: boolean;
};

export const DEFAULT_CONTROLS: Controls = {
  focus: null,
  notifications: true,
  kinds: { alert: true, mention: true, delisting: true },
  streaming: false,
  volume: VOLUME.default,
  deafened: false,
};

/** `value` on the scale's steps, or the default when it is not a number. */
function onScale(value: string | undefined, scale: Scale & { default: number }) {
  const number = Number(value);
  if (value === undefined || value === "" || !Number.isFinite(number)) return scale.default;
  return snap(number, scale);
}

function parseFocus(value: string | undefined): Controls["focus"] {
  const [preset, time] = (value ?? "").split("_");
  const until = Number(time);
  if (!isOneOf(FOCUS_PRESET_IDS, preset) || !Number.isSafeInteger(until) || until <= 0) {
    return null;
  }
  return { preset, until };
}

/** The settings from the cookie's value; anything missing or malformed takes its default. */
export function parseControls(value: string | undefined): Controls {
  const [version, focus, notifications, kinds, streaming, volume, deafened] = (value ?? "").split(
    ".",
  );
  if (version !== "3") return DEFAULT_CONTROLS;
  return {
    focus: parseFocus(focus),
    notifications: notifications !== "0",
    kinds: recordOf(NOTIFICATION_KINDS, (kind, index) =>
      kinds?.[index] === undefined ? DEFAULT_CONTROLS.kinds[kind] : kinds[index] === "1",
    ),
    streaming: streaming === "1",
    volume: onScale(volume, VOLUME),
    deafened: deafened === "1",
  };
}

export function serializeControls(controls: Controls): string {
  const focus = controls.focus ? `${controls.focus.preset}_${controls.focus.until}` : "off";
  const kinds = NOTIFICATION_KINDS.map((kind) => (controls.kinds[kind] ? "1" : "0")).join("");
  return [
    "3",
    focus,
    controls.notifications ? "1" : "0",
    kinds,
    controls.streaming ? "1" : "0",
    controls.volume,
    controls.deafened ? "1" : "0",
  ]
    .map(String)
    .join(".");
}

export function rememberControls(controls: Controls) {
  document.cookie = `${CONTROLS_COOKIE}=${serializeControls(controls)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

/** Whether a Focus session runs at `now`. */
export function isFocused(controls: Controls, now: number): boolean {
  return controls.focus !== null && controls.focus.until > now;
}

/** How a notification of `kind` reaches the person at `now`, after kinds, Focus and the pause. */
export function delivery(
  controls: Controls,
  kind: NotificationKind,
  now: number,
): { shown: boolean; toast: boolean; chime: boolean } {
  const shown = controls.kinds[kind];
  const interrupts = shown && controls.notifications && !isFocused(controls, now);
  return {
    shown,
    toast: interrupts,
    chime: interrupts && !controls.deafened && controls.volume > 0,
  };
}
