"use client";

import type { ChatRoom, MessageId, ReportReason, RoomAction, RoomPerson } from "@dexera/api-client";
import { type RefObject, useState } from "react";
import { FormDialog, type OpenedDialog } from "@/components/form-dialog/form-dialog";
import { LogList } from "@/components/moderation/log-list";
import type { Someone } from "@/components/moderation/person";
import { type Step, StepDialog, useSteps } from "@/components/steps/steps";
import { fetchRoomLog, leaveRoom, removeMessage } from "./api";
import { DeleteStep, FateStep, GiveStep, HeirStep } from "./room-leaving";
import { People, Reports } from "./room-lists";
import { type Acted, Profile, StandingStep, TransferStep } from "./room-person";
import { NoteStep, ReasonStep, SentStep } from "./room-report";
import type { Candidate, Reported, RoomDialog } from "./room-tools";

/** What the dialogs tell the conversation. */
export type RoomOutcome = {
  /** Something was done to someone. */
  onActed: (person: RoomPerson, action: RoomAction) => void;
  onMessageRemoved: (message: MessageId) => void;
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
  | { kind: "standing" | "transfer"; person: RoomPerson }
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
          body: <People room={room} onPerson={toPerson} />,
        };
      case "reports":
        return {
          title: "Reported messages",
          body: <Reports room={room} onPerson={toPerson} onRemoved={outcome.onMessageRemoved} />,
        };
      case "log":
        return {
          title: "Moderation log",
          body: (
            <LogList
              load={(before, signal) => fetchRoomLog(room.id, before, signal)}
              empty="Nothing here yet."
            />
          ),
        };
      case "person":
        return {
          title: room.name,
          body: (
            <Profile
              room={room}
              person={at.person}
              blocked={isBlocked(at.person.id)}
              onActed={onActed}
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
          title: `Moderate ${at.person.name}`,
          body: <StandingStep room={room} person={at.person} onActed={onActed} />,
        };
      case "transfer":
        return {
          title: "Transfer ownership?",
          body: <TransferStep room={room} person={at.person} onActed={onActed} />,
        };
      case "report":
        return {
          title: reportHeading(at.about),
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
          description:
            at.about.kind === "message" && room.visibility === "private"
              ? "Dexera staff will see this message and no other."
              : "Only Dexera staff can see who reported it.",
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
          title: "Report sent",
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
          title: `Leave ${room.name}?`,
          body: (
            <FateStep onGive={() => go({ kind: "heir" })} onDelete={() => go({ kind: "delete" })} />
          ),
        };
      case "heir":
        return {
          title: "Choose a new owner",
          body: (
            <HeirStep room={room} recent={recent} onHeir={(heir) => go({ kind: "give", heir })} />
          ),
        };
      case "give":
        return {
          title: "Transfer and leave?",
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

function RemoveMessageDialog({
  room,
  message,
  author,
  onRemoved,
  ...opened
}: OpenedDialog & { room: ChatRoom; message: MessageId; author: string; onRemoved: () => void }) {
  return (
    <FormDialog
      {...opened}
      title={`Delete ${author}'s message?`}
      description="This can't be undone."
      submit="Delete message"
      destructive
      fieldOf={{}}
      validate={() => ({})}
      action={() => removeMessage(room.id, message)}
      onDone={onRemoved}
    />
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
          ? "You'll need the password to come back."
          : "You can come back anytime."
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
