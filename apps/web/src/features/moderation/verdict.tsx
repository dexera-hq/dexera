"use client";

import type { ReportDetail } from "@dexera/api-client";
import {
  CheckmarkCircle02Icon,
  Delete02Icon,
  InboxCheckIcon,
  LegalHammerIcon,
  Message01Icon,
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

/** The first question, under the case: what was found. */
export function Findings({ onFind }: { onFind: (finding: Finding) => void }) {
  return (
    <section className={styles.findings} aria-label="What did you find?">
      <h4 className={list.whoName}>What did you find?</h4>
      <Rows label="What did you find?">
        <RowButton
          icon={LegalHammerIcon}
          title="Breaks the rules"
          onClick={() => onFind("broken")}
        />
        <RowButton
          icon={CheckmarkCircle02Icon}
          title="No violation"
          onClick={() => onFind("nothing")}
        />
        <RowButton
          icon={InboxCheckIcon}
          title="Already handled"
          onClick={() => onFind("handled")}
        />
      </Rows>
    </section>
  );
}

const LINE_ICONS: Record<Line["about"], IconSvgElement> = {
  thing: Message01Icon,
  author: UserBlock01Icon,
};

/**
 * One decision about a report, a question at a time, then a receipt of everything it does before it
 * is done. The steps run in order, the report last: one that fails leaves the report open, and
 * trying again skips what is already done.
 */
export function VerdictDialog({
  detail,
  onDecided,
  ...opened
}: OpenedDialog & {
  detail: ReportDetail;
  onDecided: (decided: Decided) => void;
}) {
  const { report } = detail;
  const may = {
    deletable:
      report.kind === "room" ? report.room_id != null : detail.may_delete && report.message_there,
    suspendable: detail.may_suspend && !detail.suspended,
  };
  const path = questions(may);
  const { step: at, go, back, key, forward } = useSteps<Question>(path[0] ?? "review");
  const [choice, setChoice] = useState<Decision & { asked: boolean }>({
    gone: false,
    stop: 0,
    asked: false,
  });
  const decision = decisionOf(choice, may);
  // A later step failed: trying again does not delete twice.
  const deleted = useRef(false);
  const next = () => {
    const following = path[path.indexOf(at) + 1];
    if (following) go(following);
  };
  const stop = SUSPENSION_STOPS[decision.stop];
  const author = detail.context.find(({ author }) => author.id === report.person_id)?.author;
  const picture = (size: "md" | "xl") => (
    <Avatar size={size} name={report.person} {...avatarSrc(author?.avatar)} aria-hidden />
  );
  const doing = acts(decision);
  const lines = receipt(decision, report);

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
    await handleReport(report.id, "resolve", note);
    return {
      title: "Report resolved",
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
          title: room ? "Delete the room?" : "Delete the message?",
          body: (
            <>
              {message(choice.asked && choice.gone)}
              <Rows label={room ? "The room" : "The message"}>
                <RowButton
                  icon={Delete02Icon}
                  tone="danger"
                  title={room ? `Delete ${report.room ?? "the room"}` : "Delete message"}
                  current={choice.asked && choice.gone}
                  onClick={() => decide(true)}
                />
                <RowButton
                  icon={room ? UserMultipleIcon : ViewIcon}
                  title="Keep it"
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
          title: `Suspend ${report.person}?`,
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
          title: doing ? "Confirm" : "Resolve the report?",
          body: (
            <>
              {message(decision.gone)}
              {lines.length > 0 && (
                <ul className={styles.receipt} aria-label="What happens">
                  {lines.map(({ about, text }) => (
                    <li key={about}>
                      <Icon icon={LINE_ICONS[about]} size={18} />
                      <span>{text}</span>
                    </li>
                  ))}
                </ul>
              )}
              <Commit
                plan={{
                  key: JSON.stringify(decision),
                  tone: decision.gone ? "danger" : (stop?.tone ?? "calm"),
                  hold: doing,
                  icon: LegalHammerIcon,
                  ...(decision.gone ? { text: "Deleting can't be undone." } : {}),
                  label: doing ? "Confirm" : "Resolve report",
                  done: "Done",
                  asks: decision.stop > 0,
                  run,
                }}
                onDone={onDecided}
              />
            </>
          ),
        };
    }
  };
  return <StepDialog {...opened} step={step()} stepKey={key} forward={forward} onBack={back} />;
}
