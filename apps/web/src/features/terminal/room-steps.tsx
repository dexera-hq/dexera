"use client";

import {
  API_LIMITS,
  type ChatRoom,
  type Report,
  type ReportReason,
  type RoomAction,
  type RoomPerson,
} from "@dexera/api-client";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { type RefObject, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Input } from "@/components/arc/input/input";
import { FormDialog, type OpenedDialog } from "@/components/form-dialog/form-dialog";
import { Icon } from "@/components/icon/icon";
import { FetchedView } from "@/components/moderation/fetched-view";
import { LogList } from "@/components/moderation/log-list";
import list from "@/components/moderation/moderation.module.css";
import { Reason } from "@/components/moderation/reason";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import { type Step, StepDialog, useSteps } from "@/components/steps/steps";
import { avatarSrc } from "@/lib/account";
import { leaveIfSignedOut } from "@/lib/login";
import { overLimit } from "@/lib/text";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { fetchPeople, fetchRoomLog, fetchRoomReports, leaveRoom, removeMessage } from "./api";
import { DeleteStep, FateStep, GiveStep, HeirStep } from "./room-leaving";
import { type Acted, Profile, RoleStep, Standing, StandingStep, TransferStep } from "./room-person";
import { NoteStep, ReasonStep, SentStep } from "./room-report";
import type { Candidate, Reported, RoomDialog, Someone } from "./room-tools";

/** What the dialogs tell the conversation. */
export type RoomOutcome = {
  /** Something was done to someone. */
  onActed: (person: RoomPerson, action: RoomAction) => void;
  onMessageRemoved: (message: number) => void;
  onBlock: (person: Someone, on: boolean) => void;
  onLeft: () => void;
  onDeleted: () => void;
};

type Props = {
  room: ChatRoom;
  dialog: RoomDialog;
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  isBlocked: (person: string) => boolean;
  /** Who wrote lately, for an owner to choose from. */
  recent: readonly Candidate[];
} & RoomOutcome;

/** The dialog that is open, if any. It keeps what it shows while it leaves. */
export function RoomDialogs(props: Props) {
  const { room, dialog, open, onClose, returnFocus } = props;
  const opened: OpenedDialog = {
    open,
    onOpenChange: (next) => {
      if (!next) onClose();
    },
    returnFocus,
  };
  // As it was when asked: giving the room away changes it while the dialog leaves.
  const [owned] = useState(room.owned);
  if (dialog.kind === "remove_message")
    return (
      <RemoveMessageDialog
        {...opened}
        room={room}
        {...dialog}
        onRemoved={() => props.onMessageRemoved(dialog.message)}
      />
    );
  if (dialog.kind === "leave" && !owned)
    return <LeaveDialog {...opened} room={room} onLeft={props.onLeft} />;
  return <RoomSteps {...props} opened={opened} dialog={dialog} />;
}

/** Where someone is in the room's dialog. */
type At =
  | Exclude<RoomDialog, { kind: "remove_message" }>
  | { kind: "standing" | "role" | "transfer"; person: RoomPerson }
  | { kind: "note"; about: Reported; reason: ReportReason }
  | { kind: "sent"; about: Reported }
  | { kind: "heir" }
  | { kind: "give"; heir: Candidate };

function RoomSteps({
  room,
  dialog,
  opened,
  onClose,
  isBlocked,
  recent,
  ...outcome
}: Omit<Props, "dialog"> & {
  dialog: Exclude<RoomDialog, { kind: "remove_message" }>;
  opened: OpenedDialog;
}) {
  const { step: at, go, end, back, key, forward } = useSteps<At>(dialog);
  // What was typed and chosen stays as steps go back and forth.
  const [note, setNote] = useState("");
  const [reason, setReason] = useState<ReportReason | null>(null);
  const toPerson = (person: Someone) => go({ kind: "person", person });
  const onActed = ([person, action]: Acted) => {
    onClose();
    outcome.onActed(person, action);
  };
  const onLeft = () => {
    onClose();
    outcome.onLeft();
  };
  const onDeleted = () => {
    onClose();
    outcome.onDeleted();
  };

  const step = (): Step => {
    switch (at.kind) {
      case "people":
        return {
          title: "People",
          description:
            room.visibility === "private"
              ? "Everyone in this private room."
              : "Anyone can take part in a public room. These people run it.",
          body: <People room={room} onPerson={toPerson} />,
        };
      case "reports":
        return {
          title: "Reported messages",
          description: "People reported these to Dexera. Who did is kept private.",
          body: <Reports room={room} onPerson={toPerson} onRemoved={outcome.onMessageRemoved} />,
        };
      case "log":
        return {
          title: "Moderation log",
          description:
            "What was done in this room. Nobody can change it, and it is kept for a year.",
          body: (
            <LogList
              load={(before, signal) => fetchRoomLog(room.id, before, signal)}
              empty="Nothing has been done here yet."
            />
          ),
        };
      case "person":
        return {
          title: `In ${room.name}`,
          body: (
            <Profile
              room={room}
              person={at.person}
              blocked={isBlocked(at.person.id)}
              onChoose={(choice, person) => {
                if (choice === "report") go({ kind: "report", about: { kind: "person", person } });
                else if (choice === "block") {
                  onClose();
                  outcome.onBlock(person, !isBlocked(person.id));
                } else go({ kind: choice, person });
              }}
            />
          ),
        };
      case "standing":
        return {
          title: `What about ${at.person.name}?`,
          description: "Drag to choose. Nothing happens until you confirm.",
          body: <StandingStep room={room} person={at.person} onActed={onActed} />,
        };
      case "role":
        return {
          title: at.person.actions.includes("make_moderator")
            ? "Make them a moderator?"
            : "Remove as moderator?",
          body: <RoleStep room={room} person={at.person} onActed={onActed} />,
        };
      case "transfer":
        return {
          title: "Give them the room?",
          body: <TransferStep room={room} person={at.person} onActed={onActed} />,
        };
      case "report":
        return {
          title: reportHeading(at.about),
          description: "Choose what describes it best.",
          body: (
            <ReasonStep
              about={at.about}
              reason={reason}
              onReason={(next) => {
                setReason(next);
                go({ kind: "note", about: at.about, reason: next });
              }}
            />
          ),
        };
      case "note":
        return {
          title: "Send it to Dexera?",
          description: `${
            at.about.kind === "message" && room.visibility === "private"
              ? "Dexera staff will see this one message and no other in this private room."
              : "Dexera staff will look at it."
          } Nobody you report, and nobody who runs the room, is told it was you.`,
          body: (
            <NoteStep
              room={room}
              about={at.about}
              reason={at.reason}
              note={note}
              onNote={setNote}
              onSent={() => end({ kind: "sent", about: at.about })}
            />
          ),
        };
      case "sent":
        return {
          title: "Thank you",
          description: "Your report was sent. It helps keep the room worth reading.",
          body: (
            <SentStep
              about={at.about}
              isBlocked={isBlocked}
              onBlock={outcome.onBlock}
              onClose={onClose}
            />
          ),
        };
      case "leave":
        return {
          title: "Before you leave",
          description: `You own ${room.name}. What should become of it?`,
          body: (
            <FateStep onGive={() => go({ kind: "heir" })} onDelete={() => go({ kind: "delete" })} />
          ),
        };
      case "heir":
        return {
          title: "Who should have it?",
          body: (
            <HeirStep room={room} recent={recent} onHeir={(heir) => go({ kind: "give", heir })} />
          ),
        };
      case "give":
        return {
          title: "Give it and leave?",
          body: <GiveStep room={room} heir={at.heir} onLeft={onLeft} />,
        };
      case "delete":
        return {
          title: "Delete the room?",
          body: <DeleteStep room={room} onDeleted={onDeleted} />,
        };
    }
  };
  return <StepDialog {...opened} step={step()} stepKey={key} forward={forward} onBack={back} />;
}

const reportHeading = (about: Reported) =>
  about.kind === "message"
    ? "Report this message"
    : about.kind === "person"
      ? `Report ${about.person.name}`
      : "Report this room";

/** Everyone the room lists, by what they are and how they stand. Choosing one opens their card. */
function People({ room, onPerson }: { room: ChatRoom; onPerson: (person: Someone) => void }) {
  const { state, reload } = useFetched(
    (signal) => fetchPeople(room.id, signal),
    "The room's people could not load.",
  );
  return (
    <FetchedView state={state} label="Loading people" onRetry={reload}>
      {({ people }) =>
        GROUPS.map(({ title, has }) => {
          const members = people.filter(has);
          if (members.length === 0) return null;
          return (
            <section key={title} aria-label={title}>
              <h3 className={list.group}>
                {title} · {members.length}
              </h3>
              <ul className={`${list.list} ${list.bleed}`}>
                {members.map((person) => (
                  <li key={person.id}>
                    <button type="button" className={list.open} onClick={() => onPerson(person)}>
                      <Avatar name={person.name} {...avatarSrc(person.avatar)} aria-hidden />
                      <span className={list.text}>
                        <span className={list.name}>
                          {person.name}
                          {person.you && <span className={list.detail}>You</span>}
                        </span>
                        <Standing person={person} />
                      </span>
                      <Icon icon={ArrowRight01Icon} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      }
    </FetchedView>
  );
}

const out = (person: RoomPerson) => person.shut_out != null;
const GROUPS: readonly { title: string; has: (person: RoomPerson) => boolean }[] = [
  { title: "Runs the room", has: (person) => !out(person) && person.role !== "member" },
  {
    title: "Timed out",
    has: (person) => !out(person) && person.role === "member" && person.timed_out_until_ms != null,
  },
  {
    title: "Members",
    has: (person) => !out(person) && person.role === "member" && person.timed_out_until_ms == null,
  },
  { title: "Kept out", has: out },
];

/** Why, for the log. Twice the limit can be typed, so a long reason is told so. */
function ReasonInput({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}) {
  return (
    <Input
      label="Reason (optional)"
      description="Kept in the moderation log."
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={API_LIMITS.reason_chars * 2}
      autoComplete="off"
      {...(error ? { error } : {})}
    />
  );
}

const reasonProblem = (reason: string) => {
  const problem = overLimit(reason, API_LIMITS.reason_chars);
  return problem ? { note: problem } : {};
};

function RemoveMessageDialog({
  room,
  message,
  author,
  onRemoved,
  ...opened
}: OpenedDialog & { room: ChatRoom; message: number; author: string; onRemoved: () => void }) {
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      {...opened}
      title={`Delete ${author}'s message?`}
      description="It goes for everyone, with its reactions. This can't be undone."
      submit="Delete message"
      destructive
      fieldOf={{}}
      validate={() => reasonProblem(reason)}
      action={() => removeMessage(room.id, message, reason)}
      onDone={onRemoved}
    >
      {(errors) => <ReasonInput value={reason} onChange={setReason} error={errors.note} />}
    </FormDialog>
  );
}

/** Leaving, for anyone but the owner. */
function LeaveDialog({
  room,
  onLeft,
  ...opened
}: OpenedDialog & { room: ChatRoom; onLeft: () => void }) {
  return (
    <FormDialog
      {...opened}
      title={`Leave ${room.name}?`}
      description={
        room.visibility === "private"
          ? "You'll need its name and password to come back. Your messages stay."
          : "It moves to the rooms you left, where you can come back. Your messages stay, and mentions there no longer reach you."
      }
      submit="Leave room"
      destructive
      fieldOf={{}}
      validate={() => ({})}
      action={() => leaveRoom(room.id)}
      onDone={onLeft}
    />
  );
}

/** Open reports of messages here, each with its bin and a way to its author. */
function Reports({
  room,
  onPerson,
  onRemoved,
}: {
  room: ChatRoom;
  onPerson: (person: Someone) => void;
  onRemoved: (message: number) => void;
}) {
  const { state, reload, replace } = useFetched(
    (signal) => fetchRoomReports(room.id, signal),
    "Reports could not load.",
  );
  const [problem, setProblem] = useState<string | null>(null);
  const remove = async (report: Report, message: number) => {
    setProblem(null);
    try {
      await removeMessage(room.id, message, "");
      onRemoved(message);
      replace((page) => ({
        ...page,
        reports: page.reports.map((item) =>
          item.id === report.id ? { ...item, message_there: false } : item,
        ),
      }));
    } catch (error) {
      if (!leaveIfSignedOut(error))
        setProblem(failureMessage(error, "The message wasn't deleted."));
    }
  };
  return (
    <FetchedView state={state} label="Loading reports" onRetry={reload}>
      {({ reports, has_more }) =>
        reports.length === 0 ? (
          <p className={list.empty}>Nothing reported. All quiet here.</p>
        ) : (
          <div className={list.stack}>
            {problem && <Alert tone="danger" title={problem} />}
            <ul className={list.list} aria-label="Reported messages">
              {reports.map((report) => (
                <li key={report.id} className={list.report}>
                  <div className={list.reportHead}>
                    <button
                      type="button"
                      className={`${list.open} ${list.bleed}`}
                      aria-label={`About ${report.person}`}
                      onClick={() => onPerson({ id: report.person_id, name: report.person })}
                    >
                      <Avatar name={report.person} aria-hidden />
                      <span className={list.text}>
                        <span className={list.name}>{report.person}</span>
                        <span className={list.badges}>
                          {report.reasons.map((reason) => (
                            <Reason key={reason} reason={reason} />
                          ))}
                          {report.reports > 1 && (
                            <span className={list.detail}>{report.reports} people</span>
                          )}
                        </span>
                      </span>
                      <Icon icon={ArrowRight01Icon} />
                    </button>
                    {report.message_there && report.message != null && (
                      <DeleteButton
                        size="sm"
                        variant="ghost"
                        label="Delete message"
                        confirmLabel="Delete for everyone"
                        onConfirm={() => void remove(report, report.message as number)}
                      />
                    )}
                  </div>
                  <blockquote
                    className={list.quote}
                    data-gone={report.message_there ? undefined : ""}
                  >
                    {report.body}
                  </blockquote>
                  {!report.message_there && <p className={list.detail}>Deleted</p>}
                </li>
              ))}
            </ul>
            {has_more && <p className={list.empty}>Only the newest reports are shown.</p>}
          </div>
        )
      }
    </FetchedView>
  );
}
