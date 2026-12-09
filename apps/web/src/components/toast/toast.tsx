"use client";

import type { ReactNode } from "react";
import {
  type ToastAction as RareToastAction,
  Toaster as RareToaster,
  type ToastType as RareToastType,
  toast as rare,
} from "@/components/rare/toast/toast";

/** What a toast is about; each has its glyph. Rare UI's untyped default is left out. */
export type ToastType = Exclude<RareToastType, "default">;

export type ToastAction = RareToastAction;

export type ToastOptions = {
  /** Reuse an id to update a toast in place instead of stacking a new one. */
  id?: string;
  type?: ToastType;
  title: string;
  description?: string;
  /** Shown in the tile instead of the type's glyph, such as a market's logo. */
  icon?: ReactNode;
  /** Closes the toast after it runs. */
  action?: ToastAction;
  /** Milliseconds before it closes itself; loading toasts wait for an update. Infinity keeps it. */
  duration?: number;
};

/** How long a toast stays; warnings and errors stay 1.6 times longer, as they ask more of the reader. */
const DURATION = 6000;
const LONGER = 1.6;

/** Left undefined for loading, which Rare UI keeps up until it is updated. */
const lasting = (type: ToastType) =>
  type === "loading"
    ? undefined
    : type === "error" || type === "warning"
      ? DURATION * LONGER
      : DURATION;

let made = 0;

/**
 * Shows a toast and returns its id: a short, non-blocking result of what someone just did, or
 * something that arrived. The one toast entry point; features never import the vendor toast.
 */
export function showToast({
  id = `toast-${++made}`,
  type = "info",
  title,
  duration,
  ...rest
}: ToastOptions): string {
  rare[type](title, { id, duration: duration ?? lasting(type), ...rest });
  return id;
}

/** Closes one toast, or every toast without an id. */
export function dismissToast(id?: string) {
  rare.dismiss(id);
}

/**
 * Where toasts show: render it once, in the dashboard. Hovering or focusing the stack fans it out,
 * timers pause while it is open or the tab is hidden, a swipe dismisses and Alt+T focuses it.
 */
export function Toaster() {
  return <RareToaster containerAriaLabel="Notifications" />;
}
