"use client";

import type { AuditAction, AuditEntry, AuditLog } from "@dexera/api-client";
import {
  Clock01Icon,
  Delete02Icon,
  Flag03Icon,
  InboxCheckIcon,
  RotateClockwiseIcon,
  UserAdd01Icon,
  UserBlock01Icon,
  UserRemove01Icon,
  UserShield01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Timeline, type TimelineEvent } from "@/components/arc/timeline/timeline";
import { Icon } from "@/components/icon/icon";
import { leaveIfSignedOut } from "@/lib/login";
import { formatUntil, MINUTE_MS } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { auditSentence } from "./copy";
import { FetchedView } from "./fetched-view";
import styles from "./moderation.module.css";
import { LogSample } from "./samples";

type Look = [icon: IconSvgElement, tone: NonNullable<TimelineEvent["tone"]>];

const LOOKS: Record<AuditAction, Look> = {
  delete_message: [Delete02Icon, "danger"],
  time_out: [Clock01Icon, "neutral"],
  end_time_out: [RotateClockwiseIcon, "success"],
  remove: [UserRemove01Icon, "danger"],
  ban: [UserBlock01Icon, "danger"],
  readmit: [UserAdd01Icon, "success"],
  make_moderator: [UserShield01Icon, "neutral"],
  unmake_moderator: [UserShield01Icon, "neutral"],
  transfer: [UserShield01Icon, "neutral"],
  delete_room: [Delete02Icon, "danger"],
  suspend: [UserBlock01Icon, "danger"],
  end_suspension: [RotateClockwiseIcon, "success"],
  set_role: [UserShield01Icon, "neutral"],
  view_report: [Flag03Icon, "neutral"],
  close_report: [InboxCheckIcon, "success"],
  reopen_report: [RotateClockwiseIcon, "neutral"],
};

function event(entry: AuditEntry, rooms: boolean): TimelineEvent {
  const [icon, tone] = LOOKS[entry.action];
  const { actor, does } = auditSentence(entry);
  const meta = [
    rooms && entry.room,
    entry.until_ms != null && `until ${formatUntil(entry.until_ms)}`,
    entry.reason,
  ].filter(Boolean);
  return {
    id: String(entry.id),
    at: entry.at_ms,
    actor,
    title: does,
    icon: <Icon icon={icon} />,
    tone,
    ...(meta.length > 0 ? { meta: meta.join(" · ") } : {}),
  };
}

/** The audit log as a timeline, newest first, a page at a time. */
export function LogList({
  load,
  empty,
  rooms = false,
}: {
  load: (before: number | undefined, signal?: AbortSignal) => Promise<AuditLog>;
  empty: string;
  /** Names the room of each entry. */
  rooms?: boolean;
}) {
  const { state, reload, replace } = useFetched(
    (signal) => load(undefined, signal),
    "The log could not load.",
  );
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => window.clearInterval(timer);
  }, []);
  const older = async (last: number) => {
    setPending(true);
    setProblem(null);
    try {
      const page = await load(last);
      replace((log) => ({ ...page, entries: [...log.entries, ...page.entries] }));
    } catch (error) {
      if (!leaveIfSignedOut(error)) setProblem(failureMessage(error, "The log could not load."));
    } finally {
      setPending(false);
    }
  };
  return (
    <FetchedView state={state} label="Loading the log" sample={<LogSample />} onRetry={reload}>
      {(log) => {
        const last = log.entries.at(-1);
        if (!last) return <p className={styles.nothing}>{empty}</p>;
        return (
          <div className={styles.timeline}>
            <Timeline
              label="Log"
              now={now}
              // It shows only once loaded, in the browser, so this is never the server's.
              timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
              events={log.entries.map((entry) => event(entry, rooms))}
            />
            {problem && (
              <p className={styles.empty} role="alert">
                {problem}
              </p>
            )}
            {log.has_more && (
              <div className={styles.more}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  loading={pending}
                  onClick={() => void older(last.id)}
                >
                  Load earlier entries
                </Button>
              </div>
            )}
          </div>
        );
      }}
    </FetchedView>
  );
}
