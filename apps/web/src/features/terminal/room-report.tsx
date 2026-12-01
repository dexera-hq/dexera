"use client";

import {
  API_LIMITS,
  type ChatRoom,
  type ReportReason,
  type ReportSubject,
} from "@dexera/api-client";
import { Tick02Icon, ViewOffSlashIcon } from "@hugeicons/core-free-icons";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Switch } from "@/components/arc/switch/switch";
import { Icon } from "@/components/icon/icon";
import list from "@/components/moderation/moderation.module.css";
import { Portrait, type Someone } from "@/components/moderation/person";
import { REASON_LIST, REASONS, Reason } from "@/components/moderation/reason";
import { MessageCard, RowButton, Rows } from "@/components/steps/steps";
import { SubmissionNotice } from "@/components/submission/submission-notice";
import { useSubmission } from "@/components/submission/use-submission";
import { overLimit } from "@/lib/text";
import { formatTime } from "@/lib/time";
import { fileReport } from "./api";
import type { Reported } from "./room-tools";

/** What a report is about, as the API has it. */
function subjectOf(about: Reported): ReportSubject {
  switch (about.kind) {
    case "message":
      return { kind: "message", message: about.message };
    case "person":
      return { kind: "person", person: about.person.id };
    case "room":
      return { kind: "room" };
  }
}

/** The message a report is about, as it looks in the room. */
function Subject({ about }: { about: Reported }) {
  if (about.kind !== "message") return null;
  return (
    <MessageCard
      picture={<Portrait person={about.author} />}
      name={about.author.name}
      time={formatTime(about.sentAt)}
      body={about.body}
    />
  );
}

/** What is wrong, one row each. */
export function ReasonStep({
  about,
  reason,
  onReason,
}: {
  about: Reported;
  reason: ReportReason | null;
  onReason: (reason: ReportReason) => void;
}) {
  return (
    <>
      <Subject about={about} />
      <Rows label="What's wrong">
        {REASON_LIST.map((value) => (
          <RowButton
            key={value}
            icon={REASONS[value].icon}
            title={REASONS[value].name}
            current={reason === value}
            onClick={() => onReason(value)}
          />
        ))}
      </Rows>
    </>
  );
}

/** What else staff should know, and sending it. */
export function NoteStep({
  room,
  about,
  reason,
  note,
  onNote,
  onSent,
}: {
  room: ChatRoom;
  about: Reported;
  reason: ReportReason;
  note: string;
  onNote: (note: string) => void;
  onSent: () => void;
}) {
  const { pending, problems, limit, held, submit } = useSubmission<"note">();
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const problem = overLimit(note, API_LIMITS.report_note_chars);
    void submit(
      problem ? { note: problem } : {},
      () =>
        fileReport({
          room: room.id,
          reason,
          subject: subjectOf(about),
          ...(note.trim() ? { note: note.trim() } : {}),
        }),
      onSent,
    );
  };
  return (
    <form className={list.stack} onSubmit={onSubmit} noValidate>
      <Subject about={about} />
      <Reason reason={reason} />
      <Input
        label="Anything to add (optional)"
        value={note}
        onChange={(event) => onNote(event.target.value)}
        maxLength={API_LIMITS.report_note_chars * 2}
        autoComplete="off"
        {...(problems.note ? { error: problems.note } : {})}
      />
      <SubmissionNotice limit={limit} problem={problems.form} />
      <Button type="submit" loading={pending} disabled={held} focusableWhenDisabled>
        Send report
      </Button>
    </form>
  );
}

/** It was sent, and what the person can do for themselves. */
export function SentStep({
  about,
  isBlocked,
  onBlock,
  onClose,
}: {
  about: Reported;
  isBlocked: (person: string) => boolean;
  onBlock: (person: Someone, on: boolean) => void;
  onClose: () => void;
}) {
  const person =
    about.kind === "message" ? about.author : about.kind === "person" ? about.person : null;
  // The block shows at once; the conversation says if it failed.
  const [blocked, setBlocked] = useState(() => person !== null && isBlocked(person.id));
  return (
    <div className={list.stack}>
      <div className={list.sent} role="status">
        <span className={list.sentMark} aria-hidden>
          <Icon icon={Tick02Icon} size={28} />
        </span>
        <span className={list.srOnly}>Report sent</span>
      </div>
      {person && (
        <section aria-label="More you can do">
          <div className={list.switchRow}>
            <Icon icon={ViewOffSlashIcon} size={20} />
            <div className={list.text}>
              <p className={list.title}>Block {person.name}</p>
            </div>
            <Switch
              aria-label={`Block ${person.name}`}
              checked={blocked}
              onCheckedChange={(on) => {
                setBlocked(on);
                onBlock(person, on);
              }}
            />
          </div>
        </section>
      )}
      <Button type="button" variant="secondary" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}
