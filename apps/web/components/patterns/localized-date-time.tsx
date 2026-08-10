"use client";

import * as React from "react";

import type { Locale } from "@/i18n/config";
import { formatDateTime } from "@/i18n/format";
import { cn } from "@/lib/utils";

function subscribeToBrowserTimeZone(callback: () => void): () => void {
  queueMicrotask(callback);
  return () => undefined;
}

function getBrowserTimeZone(): string {
  const candidate = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!candidate) {
    return "UTC";
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format();
    return candidate;
  } catch {
    return "UTC";
  }
}

interface LocalizedDateTimeProps {
  locale: Locale;
  value: string;
  className?: string;
}

function LocalizedDateTime({ locale, value, className }: LocalizedDateTimeProps) {
  const timeZone = React.useSyncExternalStore(
    subscribeToBrowserTimeZone,
    getBrowserTimeZone,
    () => "UTC",
  );

  return (
    <time className={cn("numeric", className)} dateTime={value} data-time-zone={timeZone}>
      {formatDateTime(locale, value, timeZone)}
    </time>
  );
}

export { LocalizedDateTime };
