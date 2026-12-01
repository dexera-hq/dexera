"use client";

import type { Report, ReportDetail, ReportId } from "@dexera/api-client";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Switch } from "@/components/arc/switch/switch";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import list from "@/components/moderation/moderation.module.css";
import { type Pictured, Portrait } from "@/components/moderation/person";
import { Reason } from "@/components/moderation/reason";
import { useOutcome } from "@/components/outcome/use-outcome";
import { formatMoment, formatTime } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { actOn, fetchReport, handleReport } from "./api";
import { type Finding, reportTitle } from "./decision";
import styles from "./moderation.module.css";
import { CaseSample } from "./samples";
import { type Decided, Findings } from "./verdict";

/** One report: what was said and around it, who reported it and why, and the verdict. */
export function Case({
  id,
  onBack,
  onLeft,
  onFind,
}: {
  id: ReportId;
  onBack: () => void;
  onFind: (detail: ReportDetail, finding: Finding) => void;
  onLeft: (decided: Decided) => void;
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

/** Someone's words, under who they are and when. */
function Line({
  person,
  about,
  at,
  body,
  reported = false,
  plain = false,
}: {
  person: Pictured;
  about?: ReactNode;
  at: ReactNode;
  body: string | null | undefined;
  /** It is what was reported. */
  reported?: boolean;
  /** Apart from the conversation, so it never steps back. */
  plain?: boolean;
}) {
  return (
    <div
      className={styles.line}
      data-reported={reported || undefined}
      data-plain={plain || undefined}
    >
      <Portrait size="sm" person={person} />
      <div className={list.text}>
        <p className={styles.lineHead}>
          {person.name} {about} {at && <time>{at}</time>}
        </p>
        {body && <p className={styles.lineBody}>{body}</p>}
      </div>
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
  onLeft: (decided: Decided) => void;
}) {
  const { report } = detail;
  const { failed } = useOutcome();
  const [reopening, setReopening] = useState(false);
  const inContext = detail.context.some(({ id }) => id === report.message);
  const author = detail.context.find(({ author }) => author.id === report.person_id)?.author;
  return (
    <div className={list.stack}>
      <div className={list.who}>
        <Portrait size="lg" person={{ name: report.person, avatar: author?.avatar }} />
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
            <Line
              key={message.id}
              person={message.author}
              at={formatTime(message.sent_at_ms)}
              body={message.body}
              reported={message.id === report.message}
            />
          ))}
          {/* What was kept of it, once it is gone or when nothing around it may be shown. */}
          {!inContext && report.body != null && (
            <Line
              person={{ name: report.person }}
              at={report.sent_at_ms != null && formatTime(report.sent_at_ms)}
              body={report.body}
              reported
            />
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
            <Line
              key={reporter.name}
              person={reporter}
              about={<Reason reason={reporter.reason} />}
              at={formatMoment(reporter.at_ms)}
              body={reporter.note}
              plain
            />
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
                  .then(() => {
                    onChanged();
                    onLeft({
                      title: "Report reopened",
                      undo: () =>
                        handleReport(
                          report.id,
                          report.status === "resolved" ? "resolve" : "dismiss",
                        ),
                    });
                  }, failed)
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
  const { failed } = useOutcome();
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
            .then(onEnded, failed)
            .finally(() => setEnding(false));
        }}
      />
    </div>
  );
}
