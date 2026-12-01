"use client";

import type { AuditEntry } from "@dexera/api-client";
import { Timeline, type TimelineEvent } from "@/components/arc/timeline/timeline";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import { formatUntil, MINUTE_MS } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { type LoadPage, usePaged } from "@/lib/use-paged";
import { AUDIT, auditSentence } from "./audit";
import { LoadOlder } from "./load-older";
import styles from "./moderation.module.css";
import { LogSample } from "./samples";

function event(entry: AuditEntry, rooms: boolean): TimelineEvent {
  const { icon, tone } = AUDIT[entry.action];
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
  load: LoadPage<AuditEntry>;
  empty: string;
  /** Names the room of each entry. */
  rooms?: boolean;
}) {
  const { state, reload, older } = usePaged(load, "The log could not load.");
  const now = useNow(MINUTE_MS);
  return (
    <FetchedView state={state} label="Loading the log" sample={<LogSample />} onRetry={reload}>
      {({ items }) =>
        items.length === 0 ? (
          <p className={styles.nothing}>{empty}</p>
        ) : (
          <div className={styles.timeline}>
            <Timeline
              label="Log"
              now={now}
              // It shows only once loaded, in the browser, so this is never the server's.
              timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
              events={items.map((entry) => event(entry, rooms))}
            />
            <LoadOlder older={older}>Load earlier entries</LoadOlder>
          </div>
        )
      }
    </FetchedView>
  );
}
