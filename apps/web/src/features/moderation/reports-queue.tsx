"use client";

import type { Report, ReportDetail, ReportId, ReportReason } from "@dexera/api-client";
import { InboxCheckIcon, SquareLock02Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import { LoadOlder } from "@/components/moderation/load-older";
import list from "@/components/moderation/moderation.module.css";
import { Reason } from "@/components/moderation/reason";
import { useOutcome } from "@/components/outcome/use-outcome";
import { focusFell } from "@/lib/focus";
import { shortAge } from "@/lib/time";
import { useOpened } from "@/lib/use-opened";
import { usePaged } from "@/lib/use-paged";
import { fetchReports, handleReport } from "./api";
import { type Finding, reportTitle } from "./decision";
import styles from "./moderation.module.css";
import { Case } from "./report-case";
import { CardsSample } from "./samples";
import { type Decided, VerdictDialog } from "./verdict";

const STATES = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
];

/**
 * The reports and the one chosen, side by side, or one at a time where there is no room for both.
 * Deciding one opens the next. A private room's message shows only when chosen, since that is
 * recorded, so it is never opened on the way.
 */
export function ReportsQueue() {
  const [shown, setShown] = useState("open");
  const [opened, setOpened] = useState<ReportId | null>(null);
  return (
    <div className={styles.workspace} data-opened={opened !== null || undefined}>
      <div className={styles.rail}>
        <SegmentedControl
          label="Reports shown"
          options={STATES}
          value={shown}
          onValueChange={(next) => {
            setShown(next);
            setOpened(null);
          }}
        />
        <Queue key={shown} closed={shown === "closed"} opened={opened} onOpen={setOpened} />
      </div>
    </div>
  );
}

function Queue({
  closed,
  opened,
  onOpen,
}: {
  closed: boolean;
  opened: ReportId | null;
  onOpen: (id: ReportId | null) => void;
}) {
  const { state, reload, change, older } = usePaged<Report>(
    (before, signal) => fetchReports(closed, before, signal),
    "Reports could not load.",
  );
  const reduced = useReducedMotion();
  const { done, failed } = useOutcome();
  const deciding = useOpened<ReportDetail>();
  const surface = useRef<HTMLDivElement>(null);
  const focusRow = (id: ReportId) =>
    window.requestAnimationFrame(() => {
      const row = surface.current?.querySelector<HTMLElement>(`[data-report="${id}"]`);
      if (focusFell()) (row ?? surface.current)?.focus();
    });
  // What follows a report in the list, unless opening it is for the person to choose: opening one
  // from a private room shows its message, which is recorded.
  const following = (id: ReportId) => {
    if (state.kind !== "ready" || closed) return null;
    const { items: reports } = state.data;
    const at = reports.findIndex((report) => report.id === id);
    const next = reports[at + 1] ?? reports[at - 1];
    return next && !next.private ? next.id : null;
  };
  // What is open by the time an answer comes.
  const now = useRef(opened);
  useEffect(() => {
    now.current = opened;
  }, [opened]);
  /** The report left this list. The next one opens, unless another was opened meanwhile. */
  const left = (id: ReportId, { title, undo }: Decided) => {
    if (now.current === id) {
      const next = following(id);
      onOpen(next);
      if (next === null) focusRow(id);
    }
    change((reports) => reports.filter((report) => report.id !== id));
    done(title, () =>
      undo()
        .then(() => onOpen(id))
        .finally(reload),
    );
  };
  // Nothing more to decide: the report closes at once, with Undo.
  const closing = useRef(false);
  const dismiss = ({ report: { id } }: ReportDetail, finding: Exclude<Finding, "broken">) => {
    if (closing.current) return;
    closing.current = true;
    const dismissed = finding === "nothing";
    void handleReport(id, dismissed ? "dismiss" : "resolve")
      .then(
        () =>
          left(id, {
            title: dismissed ? "Report dismissed" : "Report resolved",
            undo: () => handleReport(id, "reopen"),
          }),
        failed,
      )
      .finally(() => {
        closing.current = false;
      });
  };
  return (
    <>
      <div ref={surface} className={styles.queue} tabIndex={-1}>
        <FetchedView
          state={state}
          label="Loading reports"
          fill
          sample={<CardsSample />}
          onRetry={reload}
        >
          {({ items: reports }) => (
            <>
              {reports.length === 0 && (
                <div className={styles.clear}>
                  <Icon icon={InboxCheckIcon} size={28} />
                  <p className={list.title}>{closed ? "No closed reports." : "No open reports."}</p>
                </div>
              )}
              <ul className={styles.cards} aria-label={closed ? "Closed reports" : "Open reports"}>
                <AnimatePresence initial={false} mode="popLayout">
                  {reports.map((report) => (
                    <motion.li
                      key={report.id}
                      layout={reduced ? false : "position"}
                      exit={reduced ? { opacity: 0 } : { opacity: 0, x: 40 }}
                      transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
                    >
                      <Card report={report} current={report.id === opened} onOpen={onOpen} />
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
              <LoadOlder older={older}>Load earlier reports</LoadOlder>
            </>
          )}
        </FetchedView>
      </div>
      {deciding.opened && (
        <VerdictDialog
          key={deciding.opened.key}
          open={deciding.opened.open}
          onOpenChange={(open) => {
            if (!open) deciding.close();
          }}
          returnFocus={surface}
          detail={deciding.opened.shown}
          onDecided={(decided) => {
            deciding.close();
            if (deciding.opened) left(deciding.opened.shown.report.id, decided);
          }}
        />
      )}
      <div className={styles.case}>
        {opened === null ? (
          // Nothing is counted before it loads, or when it did not.
          state.kind === "ready" && (
            <Caseload reports={state.data.items} more={state.data.hasMore} />
          )
        ) : (
          <Case
            key={opened}
            id={opened}
            onBack={() => {
              focusRow(opened);
              onOpen(null);
            }}
            onLeft={(decided) => left(opened, decided)}
            onFind={(detail, finding) =>
              finding === "broken" ? deciding.show(detail) : dismiss(detail, finding)
            }
          />
        )}
      </div>
    </>
  );
}

/** With no report chosen: how many there are, and what they are about. */
function Caseload({ reports, more }: { reports: readonly Report[]; more: boolean }) {
  const counts = new Map<ReportReason, number>();
  for (const { reasons } of reports)
    for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const most = ranked[0]?.[1] ?? 1;
  return (
    <div className={styles.caseload}>
      <p className={styles.caseloadCount}>
        {reports.length}
        {more && "+"}
      </p>
      <p className={list.detail}>{reports.length === 1 ? "report" : "reports"}</p>
      <ul className={styles.bars} aria-label="By reason">
        {ranked.map(([reason, count]) => (
          <li key={reason} className={styles.bar}>
            <Reason reason={reason} />
            <span className={styles.barTrack} aria-hidden>
              <span style={{ width: `${(count / most) * 100}%` }} />
            </span>
            <span className={styles.barCount}>{count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Card({
  report,
  current,
  onOpen,
}: {
  report: Report;
  current: boolean;
  onOpen: (id: ReportId) => void;
}) {
  return (
    <button
      type="button"
      className={styles.card}
      data-report={report.id}
      aria-label={`Open report: ${reportTitle(report)}`}
      aria-current={current || undefined}
      onClick={() => onOpen(report.id)}
    >
      <span className={styles.cardHead}>
        <span className={styles.cardName}>
          {report.kind === "room" ? report.room : report.person}
        </span>
        <span className={list.detail}>{shortAge(report.created_at_ms, Date.now())}</span>
      </span>
      <span className={styles.cardBody}>
        {report.body ??
          (report.private && report.kind === "message" ? (
            <>
              <Icon icon={SquareLock02Icon} size={14} /> Hidden until opened
            </>
          ) : report.kind === "room" ? (
            "The whole room"
          ) : (
            "Their behavior"
          ))}
      </span>
      <span className={styles.cardFoot}>
        {report.reasons.slice(0, 2).map((reason) => (
          <Reason key={reason} reason={reason} />
        ))}
        {report.reports > 1 && <Badge size="sm">{report.reports}</Badge>}
        <span className={styles.cardRoom}>
          {report.private ? "Private room" : report.kind !== "room" && report.room}
        </span>
      </span>
    </button>
  );
}
