"use client";

import { API_LIMITS, type ChatRoom, type ReportReason } from "@dexera/api-client";
import { Tick02Icon, ViewOffSlashIcon } from "@hugeicons/core-free-icons";
import { type FormEvent, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Switch } from "@/components/arc/switch/switch";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { Icon } from "@/components/icon/icon";
import { REASONS } from "@/components/moderation/copy";
import list from "@/components/moderation/moderation.module.css";
import { REASON_ICONS, Reason } from "@/components/moderation/reason";
import { MessageCard, RowButton, Rows } from "@/components/steps/steps";
import { useSubmission } from "@/components/submission/use-submission";
import { avatarSrc } from "@/lib/account";
import { overLimit } from "@/lib/text";
import { formatTime } from "@/lib/time";
import { fileReport } from "./api";
import type { Reported, Someone } from "./room-tools";

/** The message a report is about, as it looks in the room. */
function Subject({ about }: { about: Reported }) {
  if (about.kind !== "message") return null;
  return (
    <MessageCard
      picture={<Avatar name={about.author.name} {...avatarSrc(about.author.avatar)} aria-hidden />}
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
        {REASONS.map(({ value, label }) => (
          <RowButton
            key={value}
            icon={REASON_ICONS[value]}
            title={label}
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
          ...(note.trim() ? { note } : {}),
          ...(about.kind === "message"
            ? { kind: "message", message: about.message }
            : about.kind === "person"
              ? { kind: "person", person: about.person.id }
              : { kind: "room" }),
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
        placeholder="What should we know?"
        value={note}
        onChange={(event) => onNote(event.target.value)}
        maxLength={API_LIMITS.report_note_chars * 2}
        autoComplete="off"
        {...(problems.note ? { error: problems.note } : {})}
      />
      <CooldownNotice {...limit} />
      {problems.form && !held && <Alert tone="danger" title={problems.form} />}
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
        <section className={list.field} aria-label="More you can do">
          <h3 className={list.group}>More you can do</h3>
          <div className={list.switchRow}>
            <Icon icon={ViewOffSlashIcon} size={20} />
            <div className={list.text}>
              <p className={list.title}>Block {person.name}</p>
              <p className={list.detail}>Stop seeing what they write. They aren't told.</p>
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
