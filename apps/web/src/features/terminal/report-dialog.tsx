"use client";

import { API_LIMITS, type ChatRoom, type ReportReason } from "@dexera/api-client";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { type FormEvent, useId, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Switch } from "@/components/arc/switch/switch";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { Icon } from "@/components/icon/icon";
import { Unfold } from "@/components/moderation/commit";
import { REASONS } from "@/components/moderation/copy";
import list from "@/components/moderation/moderation.module.css";
import { REASON_ICONS } from "@/components/moderation/reason";
import { useSubmission } from "@/components/submission/use-submission";
import { overLimit } from "@/lib/text";
import { fileReport } from "./api";
import type { Reported, Someone } from "./room-tools";

/** Reports something to Dexera: what is wrong, as tiles, then the same place says it was sent. */
export function ReportForm({
  room,
  about,
  blocked,
  onBlock,
  onClose,
}: {
  room: ChatRoom;
  about: Reported;
  blocked: boolean;
  onBlock: (person: Someone, on: boolean) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const group = useId();
  const { pending, problems, limit, held, submit } = useSubmission<"note">();
  const person =
    about.kind === "message" ? about.author : about.kind === "person" ? about.person : null;

  if (sent)
    return (
      <div className={list.stack}>
        <div className={list.sent} role="status">
          <span className={list.sentMark} aria-hidden>
            <Icon icon={Tick02Icon} size={28} />
          </span>
          <p className={list.whoName}>Report sent</p>
          <p className={list.detail}>Thank you. Dexera staff will look at it.</p>
        </div>
        {person && (
          <div className={list.switchRow}>
            <div className={list.text}>
              <p className={list.title}>Block {person.name} too</p>
              <p className={list.detail}>Hides what they write, only for you.</p>
            </div>
            <Switch
              aria-label={`Block ${person.name}`}
              checked={blocked}
              onCheckedChange={(on) => onBlock(person, on)}
            />
          </div>
        )}
        <Button type="button" variant="secondary" autoFocus onClick={onClose}>
          Done
        </Button>
      </div>
    );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!reason) return;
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
      () => setSent(true),
    );
  };
  return (
    <form className={list.stack} onSubmit={onSubmit} noValidate>
      {about.kind === "message" && <blockquote className={list.quote}>{about.body}</blockquote>}
      <fieldset className={list.tiles} aria-label="What's wrong">
        {REASONS.map(({ value, label }) => (
          <label key={value} className={list.tile}>
            <input
              type="radio"
              name={group}
              value={value}
              checked={reason === value}
              onChange={() => setReason(value)}
            />
            <Icon icon={REASON_ICONS[value]} size={20} />
            {label}
          </label>
        ))}
      </fieldset>
      <Unfold open={reason !== null}>
        <div className={list.stack}>
          <Input
            label="Anything to add (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={API_LIMITS.report_note_chars * 2}
            autoComplete="off"
            {...(problems.note ? { error: problems.note } : {})}
          />
          <CooldownNotice {...limit} />
          {problems.form && !held && <Alert tone="danger" title={problems.form} />}
          <Button type="submit" loading={pending} disabled={held} focusableWhenDisabled>
            Send report
          </Button>
        </div>
      </Unfold>
    </form>
  );
}
