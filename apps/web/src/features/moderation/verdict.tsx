"use client";

import type { ReportDetail } from "@dexera/api-client";
import { LegalHammerIcon } from "@hugeicons/core-free-icons";
import { useRef, useState } from "react";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Switch } from "@/components/arc/switch/switch";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { Commit } from "@/components/moderation/commit";
import list from "@/components/moderation/moderation.module.css";
import { SUSPENSION_STOPS } from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";
import { actOn, deleteRoom, handleReport } from "./api";
import { chosen, type Decision, decisionOf, sentence } from "./decision";
import styles from "./moderation.module.css";

/** What a verdict did, for its toast and what takes it back. */
export type Decided = { title: string; undo: () => Promise<unknown> };

/**
 * One decision about a report: what becomes of what was reported, where its author stands, and how
 * it closes, said as one sentence before it is done. The steps run in order, the report last: one
 * that fails leaves the report open, and trying again skips what is already done.
 */
export function Verdict({
  detail,
  onDecided,
  onChanged,
}: {
  detail: ReportDetail;
  onDecided: (decided: Decided) => void;
  onChanged: () => void;
}) {
  const { report } = detail;
  const [choice, setChoice] = useState<Decision>({ gone: false, stop: 0, resolved: false });
  const [ending, setEnding] = useState(false);
  const { toast } = useToastStack();
  // A later step failed: trying again does not delete twice.
  const deleted = useRef(false);
  const deletable =
    report.kind === "room" ? report.room_id != null : detail.may_delete && report.message_there;
  const decision = decisionOf(choice, {
    deletable,
    suspendable: detail.may_suspend && !detail.suspended,
  });
  const acts = chosen(decision);
  const stop = SUSPENSION_STOPS[decision.stop];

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
    await handleReport(report.id, acts || decision.resolved ? "resolve" : "dismiss", note);
    return {
      title: acts || decision.resolved ? "Report resolved" : "Report dismissed",
      undo: async () => {
        if (suspending) await actOn(report.person_id, { action: "end_suspension" });
        await handleReport(report.id, "reopen");
      },
    };
  };

  return (
    <div className={styles.verdict}>
      {deletable && (
        <div className={styles.verdictRow}>
          <p className={list.fieldLabel}>{report.kind === "room" ? "The room" : "The message"}</p>
          <SegmentedControl
            label={report.kind === "room" ? "The room" : "The message"}
            options={[
              { value: "keep", label: "Keep" },
              { value: "delete", label: "Delete" },
            ]}
            value={decision.gone ? "delete" : "keep"}
            onValueChange={(next) => setChoice({ ...choice, gone: next === "delete" })}
          />
        </div>
      )}
      {detail.may_suspend &&
        (detail.suspended ? (
          <div className={styles.verdictRow}>
            <p className={list.fieldLabel}>{report.person} is suspended from chat</p>
            <Switch
              aria-label={`Suspend ${report.person}`}
              checked={!ending}
              disabled={ending}
              onCheckedChange={() => {
                setEnding(true);
                void actOn(report.person_id, { action: "end_suspension" })
                  .then(onChanged, (error: unknown) => {
                    if (!leaveIfSignedOut(error))
                      toast({ type: "error", title: failureMessage(error) });
                  })
                  .finally(() => setEnding(false));
              }}
            />
          </div>
        ) : (
          <StandingDial
            label={`Suspend ${report.person}`}
            stops={SUSPENSION_STOPS}
            value={decision.stop}
            onChange={(next) => setChoice({ ...choice, stop: next })}
          />
        ))}
      {!acts && (
        <div className={styles.verdictRow}>
          <p className={list.fieldLabel}>Close as</p>
          <SegmentedControl
            label="Close as"
            options={[
              { value: "dismiss", label: "Nothing wrong" },
              { value: "resolve", label: "Dealt with" },
            ]}
            value={decision.resolved ? "resolve" : "dismiss"}
            onValueChange={(next) => setChoice({ ...choice, resolved: next === "resolve" })}
          />
        </div>
      )}
      <Commit
        plan={{
          key: JSON.stringify(decision),
          tone: decision.gone ? "danger" : (stop?.tone ?? "calm"),
          hold: acts,
          icon: LegalHammerIcon,
          text: sentence(decision, report),
          label: acts ? "Carry it out" : decision.resolved ? "Resolve report" : "Dismiss report",
          done: "Done",
          asks: "Note",
          run,
        }}
        onDone={onDecided}
      />
    </div>
  );
}
