"use client";

import { API_LIMITS, type Report, type ReportDetail } from "@dexera/api-client";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { FormDialog } from "@/components/form-dialog/form-dialog";
import { Icon } from "@/components/icon/icon";
import { reasonLabel, reportTitle } from "@/components/moderation/copy";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { focusFell } from "@/lib/focus";
import { leaveIfSignedOut } from "@/lib/login";
import { overLimit } from "@/lib/text";
import { formatMoment } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { actOn, deleteRoom, fetchReport, fetchReports, handleReport } from "./api";
import styles from "./moderation.module.css";
import { SuspendDialog } from "./people";

const STATES = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
];

/** The queue of reports, and one of them when it is opened. */
export function ReportsQueue() {
  const [shown, setShown] = useState("open");
  const [opened, setOpened] = useState<number | null>(null);
  // Focus goes to the report opened, and back to its row.
  const back = useRef<number | null>(null);
  if (opened !== null)
    return (
      <ReportView
        id={opened}
        onBack={() => {
          back.current = opened;
          setOpened(null);
        }}
      />
    );
  return (
    <>
      <div className={styles.toolbar}>
        <SegmentedControl
          label="Reports shown"
          options={STATES}
          value={shown}
          onValueChange={setShown}
        />
      </div>
      <Queue key={shown} closed={shown === "closed"} back={back} onOpen={setOpened} />
    </>
  );
}

function Queue({
  closed,
  back,
  onOpen,
}: {
  closed: boolean;
  back: RefObject<number | null>;
  onOpen: (id: number) => void;
}) {
  const { state, reload, replace } = useFetched(
    (signal) => fetchReports(closed, undefined, signal),
    "Reports could not load.",
  );
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const ready = state.kind === "ready";
  useEffect(() => {
    if (!ready || back.current === null) return;
    const row = surface.current?.querySelector<HTMLElement>(`[data-report="${back.current}"]`);
    back.current = null;
    if (focusFell()) (row ?? surface.current)?.focus();
  }, [ready, back]);
  const older = async (last: number) => {
    setPending(true);
    setProblem(null);
    try {
      const page = await fetchReports(closed, last);
      replace((shown) => ({
        ...page,
        reports: [...shown.reports, ...page.reports],
      }));
    } catch (error) {
      if (!leaveIfSignedOut(error)) setProblem(failureMessage(error, "Reports could not load."));
    } finally {
      setPending(false);
    }
  };
  return (
    <div ref={surface} className={styles.surface} tabIndex={-1}>
      <FetchedView state={state} label="Loading reports" onRetry={reload}>
        {({ reports, has_more }) => {
          const last = reports.at(-1);
          if (!last)
            return (
              <p className={list.empty}>{closed ? "No closed reports." : "No open reports."}</p>
            );
          return (
            <>
              <ul className={list.list} aria-label={closed ? "Closed reports" : "Open reports"}>
                {reports.map((report) => (
                  <Row key={report.id} report={report} onOpen={onOpen} />
                ))}
              </ul>
              {problem && (
                <p className={list.empty} role="alert">
                  {problem}
                </p>
              )}
              {has_more && (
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
  );
}

function Status({ report }: { report: Report }) {
  return (
    <>
      {report.status !== "open" && (
        <Badge size="sm" tone={report.status === "resolved" ? "success" : "neutral"}>
          {report.status === "resolved" ? "Resolved" : "Dismissed"}
        </Badge>
      )}
      {report.private && <Badge size="sm">Private room</Badge>}
      {report.reasons.map((reason) => (
        <Badge key={reason} size="sm" tone="warning">
          {reasonLabel(reason)}
        </Badge>
      ))}
    </>
  );
}

const count = (report: Report) =>
  report.reports === 1 ? "Reported once" : `Reported by ${report.reports} people`;

function Row({ report, onOpen }: { report: Report; onOpen: (id: number) => void }) {
  const title = reportTitle(report);
  return (
    <li className={list.report}>
      <p className={list.name}>
        {title}
        <Status report={report} />
      </p>
      {report.body != null ? (
        <blockquote className={list.quote}>{report.body}</blockquote>
      ) : (
        report.private &&
        report.kind === "message" && (
          <p className={list.detail}>
            The message is shown once you open the report, which is recorded.
          </p>
        )
      )}
      <p className={list.detail}>
        {count(report)}, {formatMoment(report.created_at_ms)}
      </p>
      <div className={list.buttons}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-report={report.id}
          aria-label={`Open report: ${title}`}
          onClick={() => onOpen(report.id)}
        >
          Open
        </Button>
      </div>
    </li>
  );
}

type Confirm = "resolve" | "dismiss" | "delete_message" | "delete_room" | "suspend";

/** One report: what it is about, who made it, what was said around it, and what can be done. */
function ReportView({ id, onBack }: { id: number; onBack: () => void }) {
  const { state, reload } = useFetched(
    (signal) => fetchReport(id, signal),
    "The report could not load.",
  );
  const heading = useRef<HTMLButtonElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className={styles.surface}>
      <Button ref={heading} type="button" variant="ghost" size="sm" onClick={onBack}>
        <Icon icon={ArrowLeft01Icon} />
        All reports
      </Button>
      <FetchedView state={state} label="Loading the report" onRetry={reload}>
        {(detail) => <Detail detail={detail} onChanged={reload} />}
      </FetchedView>
    </div>
  );
}

function Detail({ detail, onChanged }: { detail: ReportDetail; onChanged: () => void }) {
  const { report } = detail;
  const { toast } = useToastStack();
  const [confirm, setConfirm] = useState<{
    kind: Confirm;
    open: boolean;
    key: number;
  } | null>(null);
  const actions = useRef<HTMLDivElement>(null);
  const ask = (kind: Confirm) =>
    setConfirm((current) => ({
      kind,
      open: true,
      key: (current?.key ?? 0) + 1,
    }));
  const changed = (title: string, undo?: () => Promise<unknown>) => {
    onChanged();
    toast({
      type: "success",
      title,
      ...(undo
        ? {
            action: {
              label: "Undo",
              onClick: () =>
                void undo().then(onChanged, (error: unknown) => {
                  if (!leaveIfSignedOut(error))
                    toast({ type: "error", title: failureMessage(error) });
                }),
            },
          }
        : {}),
    });
  };
  const run = (action: Promise<unknown>, title: string) =>
    void action.then(
      () => changed(title),
      (error: unknown) => {
        if (!leaveIfSignedOut(error)) toast({ type: "error", title: failureMessage(error) });
      },
    );
  return (
    <div className={styles.detail}>
      <div className={styles.block}>
        <p className={list.name}>
          {reportTitle(report)}
          <Status report={report} />
        </p>
        {report.body != null && <blockquote className={list.quote}>{report.body}</blockquote>}
        <p className={list.detail}>
          {report.sent_at_ms != null && `Sent ${formatMoment(report.sent_at_ms)}. `}
          {count(report)}
          {report.kind === "message" && !report.message_there && ". The message is gone"}.
        </p>
        {report.handled_by && report.handled_at_ms != null && (
          <p className={list.detail}>
            {report.status === "resolved" ? "Resolved" : "Dismissed"} by {report.handled_by},{" "}
            {formatMoment(report.handled_at_ms)}
            {report.note ? `: ${report.note}` : "."}
          </p>
        )}
      </div>
      <div ref={actions} className={list.buttons} tabIndex={-1}>
        {report.status === "open" ? (
          <>
            <Button type="button" size="sm" onClick={() => ask("resolve")}>
              Resolve
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => ask("dismiss")}>
              Dismiss
            </Button>
          </>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => run(handleReport(report.id, "reopen"), "Report reopened")}
          >
            Reopen
          </Button>
        )}
        {detail.may_delete && (
          <Button type="button" size="sm" variant="danger" onClick={() => ask("delete_message")}>
            Delete message
          </Button>
        )}
        {report.kind === "room" && report.room_id && (
          <Button type="button" size="sm" variant="danger" onClick={() => ask("delete_room")}>
            Delete room
          </Button>
        )}
        {detail.may_suspend &&
          (detail.suspended ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                run(
                  actOn(report.person_id, { action: "end_suspension" }),
                  `${report.person} can chat again`,
                )
              }
            >
              End {report.person}&apos;s suspension
            </Button>
          ) : (
            <Button type="button" size="sm" variant="danger" onClick={() => ask("suspend")}>
              Suspend {report.person}
            </Button>
          ))}
      </div>
      {detail.reporters.length > 0 && (
        <div className={styles.block}>
          <h3 className={styles.subtitle}>Reported by</h3>
          <ul className={list.list}>
            {detail.reporters.map((reporter) => (
              <li key={reporter.name} className={list.row}>
                <div className={list.text}>
                  <p className={list.name}>{reporter.name}</p>
                  <p className={list.detail}>
                    {reasonLabel(reporter.reason)}, {formatMoment(reporter.at_ms)}
                  </p>
                  {reporter.note && <p className={list.title}>{reporter.note}</p>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {detail.context.length > 0 && (
        <div className={styles.block}>
          <h3 className={styles.subtitle}>In the conversation</h3>
          <ul className={list.list}>
            {detail.context.map((message) => (
              <li key={message.id} className={list.row}>
                <div className={list.text}>
                  <p className={list.name}>
                    {message.author.name}
                    {message.id === report.message && (
                      <Badge size="sm" tone="danger">
                        Reported
                      </Badge>
                    )}
                  </p>
                  <p className={list.title}>{message.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          key={confirm.key}
          kind={confirm.kind}
          report={report}
          open={confirm.open}
          onClose={() => setConfirm((current) => current && { ...current, open: false })}
          returnFocus={actions}
          onDone={changed}
        />
      )}
    </div>
  );
}

function ConfirmDialog({
  kind,
  report,
  open,
  onClose,
  returnFocus,
  onDone,
}: {
  kind: Confirm;
  report: Report;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  onDone: (title: string, undo?: () => Promise<unknown>) => void;
}) {
  const [note, setNote] = useState("");
  const opened = {
    open,
    onOpenChange: (next: boolean) => {
      if (!next) onClose();
    },
    returnFocus,
  };
  if (kind === "suspend") {
    return (
      <SuspendDialog
        {...opened}
        person={{ id: report.person_id, name: report.person }}
        onSuspended={() =>
          onDone(`${report.person} is suspended from chat`, () =>
            actOn(report.person_id, { action: "end_suspension" }),
          )
        }
      />
    );
  }
  const copy = {
    resolve: {
      title: "Resolve this report?",
      text: "Something was done about it. It can be reopened for 90 days.",
      submit: "Resolve",
      done: "Report resolved",
    },
    dismiss: {
      title: "Dismiss this report?",
      text: "There is nothing to do about it. It can be reopened for 90 days.",
      submit: "Dismiss",
      done: "Report dismissed",
    },
    delete_message: {
      title: `Delete ${report.person}'s message?`,
      text: "It goes for everyone in the room. The copy in this report stays. This can't be undone.",
      submit: "Delete message",
      done: "Message deleted",
    },
    delete_room: {
      title: `Delete ${report.room ?? "the room"}?`,
      text: "The room and every message in it go, for everyone. This can't be undone.",
      submit: "Delete room",
      done: "Room deleted",
    },
  }[kind];
  const closing = kind === "resolve" || kind === "dismiss";
  return (
    <FormDialog<unknown>
      {...opened}
      title={copy.title}
      description={copy.text}
      submit={copy.submit}
      destructive={!closing}
      fieldOf={{}}
      validate={() => {
        const problem = overLimit(note, API_LIMITS.reason_chars);
        return problem ? { note: problem } : {};
      }}
      action={() =>
        kind === "delete_room" && report.room_id
          ? deleteRoom(report.room_id)
          : handleReport(report.id, kind === "delete_room" ? "resolve" : kind, note)
      }
      onDone={() =>
        onDone(copy.done, closing ? () => handleReport(report.id, "reopen") : undefined)
      }
    >
      {(errors) =>
        kind === "delete_room" ? null : (
          <Input
            label="Note (optional)"
            description="Kept with the report and in the log."
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={API_LIMITS.reason_chars * 2}
            autoComplete="off"
            {...(errors.note ? { error: errors.note } : {})}
          />
        )
      }
    </FormDialog>
  );
}
