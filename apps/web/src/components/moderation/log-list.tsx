"use client";

import type { AuditEntry, AuditLog } from "@dexera/api-client";
import { useState } from "react";
import { Button } from "@/components/arc/button/button";
import { leaveIfSignedOut } from "@/lib/login";
import { formatMoment } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { auditSentence } from "./copy";
import { FetchedView } from "./fetched-view";
import styles from "./moderation.module.css";

/** The audit log, newest first, a page at a time. */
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
    <FetchedView state={state} label="Loading the log" onRetry={reload}>
      {(log) => {
        const last = log.entries.at(-1);
        if (!last) return <p className={styles.empty}>{empty}</p>;
        return (
          <>
            <ul className={styles.list} aria-label="Log">
              {log.entries.map((entry) => (
                <Entry key={entry.id} entry={entry} room={rooms} />
              ))}
            </ul>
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
          </>
        );
      }}
    </FetchedView>
  );
}

function Entry({ entry, room }: { entry: AuditEntry; room: boolean }) {
  const details = [
    formatMoment(entry.at_ms),
    room && entry.room,
    entry.until_ms != null && `until ${formatMoment(entry.until_ms)}`,
  ].filter(Boolean);
  return (
    <li className={styles.row}>
      <div className={styles.text}>
        <p className={styles.title}>{auditSentence(entry)}</p>
        {entry.reason && <p className={styles.detail}>{entry.reason}</p>}
        <p className={styles.detail}>{details.join(", ")}</p>
      </div>
    </li>
  );
}
