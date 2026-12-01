"use client";

import type { Report, ReportDetail, ReportReason } from "@dexera/api-client";
import { ArrowLeft01Icon, InboxCheckIcon, SquareLock02Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Switch } from "@/components/arc/switch/switch";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { Icon } from "@/components/icon/icon";
import { reportTitle } from "@/components/moderation/copy";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { Reason } from "@/components/moderation/reason";
import { avatarSrc } from "@/lib/account";
import { focusFell } from "@/lib/focus";
import { leaveIfSignedOut } from "@/lib/login";
import { formatMoment, formatTime, shortAge } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { actOn, fetchReport, fetchReports, handleReport } from "./api";
import type { Finding } from "./decision";
import styles from "./moderation.module.css";
import { CardsSample, CaseSample } from "./samples";
import { type Decided, Findings, VerdictDialog } from "./verdict";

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
  const [opened, setOpened] = useState<number | null>(null);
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
  opened: number | null;
  onOpen: (id: number | null) => void;
}) {
  const { state, reload, replace } = useFetched(
    (signal) => fetchReports(closed, undefined, signal),
    "Reports could not load.",
  );
  const reduced = useReducedMotion();
  const { toast } = useToastStack();
  const [deciding, setDeciding] = useState<{
    detail: ReportDetail;
    open: boolean;
    key: number;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const focusRow = (id: number) =>
    window.requestAnimationFrame(() => {
      const row = surface.current?.querySelector<HTMLElement>(`[data-report="${id}"]`);
      if (focusFell()) (row ?? surface.current)?.focus();
    });
  const older = async (last: number) => {
    setPending(true);
    setProblem(null);
    try {
      const page = await fetchReports(closed, last);
      replace((shown) => ({ ...page, reports: [...shown.reports, ...page.reports] }));
    } catch (error) {
      if (!leaveIfSignedOut(error)) setProblem(failureMessage(error, "Reports could not load."));
    } finally {
      setPending(false);
    }
  };
  const failed = (error: unknown) => {
    if (!leaveIfSignedOut(error)) toast({ type: "error", title: failureMessage(error) });
  };
  // What follows a report in the list, unless opening it is for the person to choose: opening one
  // from a private room shows its message, which is recorded.
  const following = (id: number) => {
    if (state.kind !== "ready" || closed) return null;
    const { reports } = state.data;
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
  const left = (id: number, { title, undo }: Decided) => {
    if (now.current === id) {
      const next = following(id);
      onOpen(next);
      if (next === null) focusRow(id);
    }
    replace((page) => ({ ...page, reports: page.reports.filter((item) => item.id !== id) }));
    toast({
      type: "success",
      title,
      action: {
        label: "Undo",
        onClick: () =>
          void undo()
            .then(() => onOpen(id), failed)
            .finally(reload),
      },
    });
  };
  const close = () => setDeciding((current) => current && { ...current, open: false });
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
          {({ reports, has_more }) => {
            const last = reports.at(-1);
            return (
              <>
                {!last && (
                  <div className={styles.clear}>
                    <Icon icon={InboxCheckIcon} size={28} />
                    <p className={list.title}>
                      {closed ? "No closed reports." : "No open reports."}
                    </p>
                  </div>
                )}
                <ul
                  className={styles.cards}
                  aria-label={closed ? "Closed reports" : "Open reports"}
                >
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
                {problem && (
                  <p className={list.empty} role="alert">
                    {problem}
                  </p>
                )}
                {has_more && last && (
                  <div className={list.more}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      loading={pending}
                      onClick={() => void older(last.id)}
                    >
                      Load earlier reports
                    </Button>
                  </div>
                )}
              </>
            );
          }}
        </FetchedView>
      </div>
      {deciding && (
        <VerdictDialog
          key={deciding.key}
          open={deciding.open}
          onOpenChange={(open) => {
            if (!open) close();
          }}
          returnFocus={surface}
          detail={deciding.detail}
          onDecided={(decided) => {
            close();
            left(deciding.detail.report.id, decided);
          }}
        />
      )}
      <div className={styles.case}>
        {opened === null ? (
          // Nothing is counted before it loads, or when it did not.
          state.kind === "ready" && (
            <Caseload reports={state.data.reports} more={state.data.has_more} />
          )
        ) : (
          <Case
            key={opened}
            id={opened}
            onBack={() => {
              focusRow(opened);
              onOpen(null);
            }}
            onLeft={(title, undo) => left(opened, { title, undo })}
            onFind={(detail, finding) =>
              finding === "broken"
                ? setDeciding((current) => ({ detail, open: true, key: (current?.key ?? 0) + 1 }))
                : dismiss(detail, finding)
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
  onOpen: (id: number) => void;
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

/** One report: what was said and around it, who reported it and why, and the verdict. */
function Case({
  id,
  onBack,
  onLeft,
  onFind,
}: {
  id: number;
  onBack: () => void;
  onFind: (detail: ReportDetail, finding: Finding) => void;
  onLeft: (title: string, undo: () => Promise<unknown>) => void;
}) {
  const { state, reload } = useFetched(
    (signal) => fetchReport(id, signal),
    "The report could not load.",
  );
  const back = useRef<HTMLButtonElement>(null);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Where the report replaces the list, its way back has focus; beside the list, the report has.
    (back.current?.offsetParent ? back.current : top.current)?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={top} className={styles.caseInner} tabIndex={-1}>
      <button ref={back} type="button" className={styles.back} onClick={onBack}>
        <Icon icon={ArrowLeft01Icon} />
        All reports
      </button>
      <FetchedView
        state={state}
        label="Loading the report"
        sample={<CaseSample />}
        onRetry={reload}
      >
        {(detail) => <Detail detail={detail} onChanged={reload} onLeft={onLeft} onFind={onFind} />}
      </FetchedView>
    </div>
  );
}

function Detail({
  detail,
  onChanged,
  onLeft,
  onFind,
}: {
  detail: ReportDetail;
  onFind: (detail: ReportDetail, finding: Finding) => void;
  onChanged: () => void;
  onLeft: (title: string, undo: () => Promise<unknown>) => void;
}) {
  const { report } = detail;
  const { toast } = useToastStack();
  const [reopening, setReopening] = useState(false);
  const inContext = detail.context.some(({ id }) => id === report.message);
  const author = detail.context.find(({ author }) => author.id === report.person_id)?.author;
  return (
    <div className={list.stack}>
      <div className={list.who}>
        <Avatar size="lg" name={report.person} {...avatarSrc(author?.avatar)} aria-hidden />
        <div className={list.text}>
          <h3 className={list.whoName}>{reportTitle(report)}</h3>
          <p className={list.badges}>
            {report.reasons.map((reason) => (
              <Reason key={reason} reason={reason} />
            ))}
            {report.private && <Badge size="sm">Private room</Badge>}
          </p>
        </div>
      </div>

      {(report.body != null || detail.context.length > 0) && (
        <section className={styles.scene} aria-label="In the conversation">
          {detail.context.map((message) => (
            <div
              key={message.id}
              className={styles.line}
              data-reported={message.id === report.message || undefined}
            >
              <Avatar
                size="sm"
                name={message.author.name}
                {...avatarSrc(message.author.avatar)}
                aria-hidden
              />
              <div className={list.text}>
                <p className={styles.lineHead}>
                  {message.author.name} <time>{formatTime(message.sent_at_ms)}</time>
                </p>
                <p className={styles.lineBody}>{message.body}</p>
              </div>
            </div>
          ))}
          {/* What was kept of it, once it is gone or when nothing around it may be shown. */}
          {!inContext && report.body != null && (
            <div className={styles.line} data-reported>
              <Avatar size="sm" name={report.person} aria-hidden />
              <div className={list.text}>
                <p className={styles.lineHead}>
                  {report.person}{" "}
                  {report.sent_at_ms != null && <time>{formatTime(report.sent_at_ms)}</time>}
                </p>
                <p className={styles.lineBody}>{report.body}</p>
              </div>
            </div>
          )}
          {report.kind === "message" && !report.message_there && (
            <p className={list.detail}>Deleted from the room</p>
          )}
        </section>
      )}

      {detail.reporters.length > 0 && (
        <section className={styles.reporters} aria-label="Reported by">
          <h4 className={list.group}>Reported by</h4>
          {detail.reporters.map((reporter) => (
            <div key={reporter.name} className={styles.reporter}>
              <Avatar size="sm" name={reporter.name} aria-hidden />
              <div className={list.text}>
                <p className={styles.lineHead}>
                  {reporter.name}
                  <Reason reason={reporter.reason} />
                  <time>{formatMoment(reporter.at_ms)}</time>
                </p>
                {reporter.note && <p className={styles.lineBody}>{reporter.note}</p>}
              </div>
            </div>
          ))}
        </section>
      )}

      {report.status === "open" ? (
        <>
          {detail.suspended && detail.may_suspend && (
            <Suspended person={report} onEnded={onChanged} />
          )}
          <Findings onFind={(finding) => onFind(detail, finding)} />
        </>
      ) : (
        <div className={styles.findings}>
          <div className={styles.verdictRow}>
            <div className={list.text}>
              <p className={list.fieldLabel}>
                {report.status === "resolved" ? "Resolved" : "Dismissed"}
                {report.handled_by && ` by ${report.handled_by}`}
              </p>
              <p className={list.detail}>
                {[
                  report.note && `“${report.note}”`,
                  report.handled_at_ms != null && formatMoment(report.handled_at_ms),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={reopening}
              onClick={() => {
                setReopening(true);
                void handleReport(report.id, "reopen")
                  .then(
                    () => {
                      onChanged();
                      onLeft("Report reopened", () =>
                        handleReport(
                          report.id,
                          report.status === "resolved" ? "resolve" : "dismiss",
                        ),
                      );
                    },
                    (error: unknown) => {
                      if (!leaveIfSignedOut(error))
                        toast({ type: "error", title: failureMessage(error) });
                    },
                  )
                  .finally(() => setReopening(false));
              }}
            >
              <Icon icon={ArrowLeft01Icon} />
              Reopen
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Someone already suspended, with a way to end it at once. */
function Suspended({
  person: { person_id, person },
  onEnded,
}: {
  person: Report;
  onEnded: () => void;
}) {
  const { toast } = useToastStack();
  const [ending, setEnding] = useState(false);
  return (
    <div className={list.switchRow}>
      <p className={list.title}>{person} is suspended from chat</p>
      <Switch
        aria-label={`Suspend ${person}`}
        checked={!ending}
        disabled={ending}
        onCheckedChange={() => {
          setEnding(true);
          void actOn(person_id, { action: "end_suspension" })
            .then(onEnded, (error: unknown) => {
              if (!leaveIfSignedOut(error)) toast({ type: "error", title: failureMessage(error) });
            })
            .finally(() => setEnding(false));
        }}
      />
    </div>
  );
}
