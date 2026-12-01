"use client";

import type { ReportDetail } from "@dexera/api-client";
import {
  CheckmarkCircle02Icon,
  Delete02Icon,
  InboxCheckIcon,
  LegalHammerIcon,
  Message01Icon,
  Tick02Icon,
  UserBlock01Icon,
  UserMultipleIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { TextMorph } from "@/components/arc/text-morph/text-morph";
import type { OpenedDialog } from "@/components/form-dialog/form-dialog";
import { Icon } from "@/components/icon/icon";
import { Commit } from "@/components/moderation/commit";
import list from "@/components/moderation/moderation.module.css";
import { SUSPENSION_STOPS } from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import {
  Hero,
  MessageCard,
  RowButton,
  Rows,
  type Step,
  StepDialog,
  useSteps,
} from "@/components/steps/steps";
import { avatarSrc } from "@/lib/account";
import { formatTime } from "@/lib/time";
import { actOn, deleteRoom, handleReport } from "./api";
import {
  acts,
  type Decision,
  decisionOf,
  type Finding,
  type Line,
  type Question,
  questions,
  receipt,
} from "./decision";
import styles from "./moderation.module.css";

/** What a verdict did, for its toast and what takes it back. */
export type Decided = { title: string; undo: () => Promise<unknown> };

/** The first question, under the case: what was found. Each answer opens the rest. */
export function Findings({ onFind }: { onFind: (finding: Finding) => void }) {
  return (
    <section className={styles.findings} aria-label="What did you find?">
      <h4 className={list.whoName}>What did you find?</h4>
      <Rows label="What did you find?">
        <RowButton
          icon={LegalHammerIcon}
          title="It breaks the rules"
          detail="Choose what happens to it and to its author"
          onClick={() => onFind("broken")}
        />
        <RowButton
          icon={CheckmarkCircle02Icon}
          title="Nothing wrong"
          detail="Dismiss the report"
          onClick={() => onFind("nothing")}
        />
        <RowButton
          icon={InboxCheckIcon}
          title="Already dealt with"
          detail="Close it, with nothing more to do"
          onClick={() => onFind("handled")}
        />
      </Rows>
    </section>
  );
}

const LINE_ICONS: Record<Line["about"], IconSvgElement> = {
  thing: Message01Icon,
  author: UserBlock01Icon,
  report: InboxCheckIcon,
};

/**
 * One decision about a report, a question at a time, then a receipt of everything it does before it
 * is done. The steps run in order, the report last: one that fails leaves the report open, and
 * trying again skips what is already done.
 */
export function VerdictDialog({
  detail,
  finding,
  hasNext,
  onDecided,
  onNext,
  ...opened
}: OpenedDialog & {
  detail: ReportDetail;
  finding: Finding;
  /** Another report may open by itself after this one. */
  hasNext: boolean;
  onDecided: (decided: Decided) => void;
  onNext: () => void;
}) {
  const { report } = detail;
  const may = {
    deletable:
      report.kind === "room" ? report.room_id != null : detail.may_delete && report.message_there,
    suspendable: detail.may_suspend && !detail.suspended,
  };
  const path = questions(finding, may);
  const {
    step: at,
    go,
    end,
    back,
    key,
    forward,
  } = useSteps<Question | "done">(path[0] ?? "review");
  const [choice, setChoice] = useState<Decision & { asked: boolean }>({
    finding,
    gone: false,
    stop: 0,
    asked: false,
  });
  const decision = decisionOf(choice, may);
  // A later step failed: trying again does not delete twice.
  const deleted = useRef(false);
  const next = () => {
    const following = path[path.indexOf(at as Question) + 1];
    if (following) go(following);
  };
  const stop = SUSPENSION_STOPS[decision.stop];
  const author = detail.context.find(({ author }) => author.id === report.person_id)?.author;
  const picture = (size: "md" | "xl") => (
    <Avatar size={size} name={report.person} {...avatarSrc(author?.avatar)} aria-hidden />
  );
  const doing = acts(decision);

  const run = async (note: string): Promise<Decided> => {
    if (decision.gone && !deleted.current) {
      if (report.kind === "room" && report.room_id) await deleteRoom(report.room_id);
      else await handleReport(report.id, "delete_message", note);
      deleted.current = true;
    }
    const suspending = stop && decision.stop > 0;
    if (suspending)
      await actOn(report.person_id, {
        action: "suspend",
        reason: note,
        ...(stop.days ? { days: stop.days } : {}),
      });
    const dismissed = decision.finding === "nothing";
    await handleReport(report.id, dismissed ? "dismiss" : "resolve", note);
    return {
      title: dismissed ? "Report dismissed" : "Report resolved",
      undo: async () => {
        if (suspending) await actOn(report.person_id, { action: "end_suspension" });
        await handleReport(report.id, "reopen");
      },
    };
  };

  const message = (gone: boolean) =>
    report.body != null && (
      <MessageCard
        picture={picture("md")}
        name={report.person}
        time={report.sent_at_ms != null ? formatTime(report.sent_at_ms) : undefined}
        body={report.body}
        gone={gone}
      />
    );

  const step = (): Step => {
    switch (at) {
      case "thing": {
        const room = report.kind === "room";
        const decide = (gone: boolean) => {
          setChoice({ ...choice, gone, asked: true });
          next();
        };
        return {
          title: room ? "What about the room?" : "What about the message?",
          body: (
            <>
              {message(choice.asked && choice.gone)}
              <Rows label={room ? "The room" : "The message"}>
                <RowButton
                  icon={Delete02Icon}
                  tone="danger"
                  title={room ? `Delete ${report.room ?? "the room"}` : "Delete it for everyone"}
                  detail={
                    room ? "With every message in it, for good" : "Its copy stays in this report"
                  }
                  current={choice.asked && choice.gone}
                  onClick={() => decide(true)}
                />
                <RowButton
                  icon={room ? UserMultipleIcon : ViewIcon}
                  title={room ? "Keep it" : "Leave it up"}
                  detail="Nothing changes for anyone"
                  current={choice.asked && !choice.gone}
                  onClick={() => decide(false)}
                />
              </Rows>
            </>
          ),
        };
      }
      case "author":
        return {
          title: `What about ${report.person}?`,
          description: "Drag to suspend them from every room. They can still read and leave.",
          body: (
            <>
              <Hero
                picture={picture("xl")}
                tone={stop && stop.tone !== "calm" ? stop.tone : "neutral"}
                mark={decision.stop > 0 ? UserBlock01Icon : undefined}
              >
                <TextMorph as="p" className={list.readout ?? ""}>
                  {decision.stop === 0 ? "No suspension" : (stop?.name ?? "")}
                </TextMorph>
              </Hero>
              <StandingDial
                label={`Suspend ${report.person}`}
                quiet
                stops={SUSPENSION_STOPS}
                value={decision.stop}
                onChange={(stop) => setChoice({ ...choice, stop })}
              />
              <Button type="button" onClick={next}>
                Continue
              </Button>
            </>
          ),
        };
      case "review":
        return {
          title: doing ? "Carry this out?" : "Close the report?",
          body: (
            <>
              {message(decision.gone)}
              <ul className={styles.receipt} aria-label="What happens">
                {receipt(decision, report).map(({ about, text, does }) => (
                  <li key={about} data-does={does || undefined}>
                    <Icon icon={LINE_ICONS[about]} size={18} />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
              <Commit
                plan={{
                  key: JSON.stringify(decision),
                  tone: decision.gone ? "danger" : (stop?.tone ?? "calm"),
                  hold: doing,
                  icon: LegalHammerIcon,
                  text: decision.gone
                    ? "Deleting can't be undone. The rest can."
                    : "It can be reopened for 90 days.",
                  label: doing
                    ? "Carry it out"
                    : finding === "nothing"
                      ? "Dismiss report"
                      : "Close report",
                  done: "Done",
                  asks: "Note",
                  run,
                }}
                onDone={(decided) => {
                  end("done");
                  onDecided(decided);
                }}
              />
            </>
          ),
        };
      case "done":
        return {
          title: "Decided",
          description: doing
            ? "It was carried out, and the report is closed."
            : "The report is closed.",
          body: (
            <div className={list.stack}>
              <div className={list.sent} role="status">
                <span className={list.sentMark} aria-hidden>
                  <Icon icon={Tick02Icon} size={28} />
                </span>
              </div>
              {hasNext && (
                <Button type="button" onClick={onNext}>
                  Next report
                </Button>
              )}
              <Button
                type="button"
                variant={hasNext ? "ghost" : "secondary"}
                onClick={() => opened.onOpenChange(false)}
              >
                Done
              </Button>
            </div>
          ),
        };
    }
  };
  return <StepDialog {...opened} step={step()} stepKey={key} forward={forward} onBack={back} />;
}
