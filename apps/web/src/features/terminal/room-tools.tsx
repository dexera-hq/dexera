"use client";

import {
  type AccountId,
  API_LIMITS,
  type ChatRoom,
  type Report,
  type RoomAction,
  type RoomPerson,
} from "@dexera/api-client";
import {
  ArrowRight01Icon,
  Delete02Icon,
  Flag03Icon,
  LegalDocument01Icon,
  Logout03Icon,
  MoreHorizontalIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { type ReactNode, type RefObject, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { Input } from "@/components/arc/input/input";
import { FormDialog, type OpenedDialog } from "@/components/form-dialog/form-dialog";
import { Icon } from "@/components/icon/icon";
import { Commit } from "@/components/moderation/commit";
import { FetchedView } from "@/components/moderation/fetched-view";
import { LogList } from "@/components/moderation/log-list";
import list from "@/components/moderation/moderation.module.css";
import { Reason } from "@/components/moderation/reason";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import { avatarSrc } from "@/lib/account";
import { focusOnClose } from "@/lib/focus";
import { leaveIfSignedOut } from "@/lib/login";
import { overLimit } from "@/lib/text";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { fetchPeople, fetchRoomLog, fetchRoomReports, leaveRoom, removeMessage } from "./api";
import { type Candidate, deletion, OwnerLeaves } from "./owner-leaves";
import { PersonCard, Standing } from "./person-card";
import { ReportForm } from "./report-dialog";
import styles from "./rooms.module.css";

/** Someone, as much of them as a dialog names. */
export type Someone = { id: AccountId; name: string };

/** What a report is about. */
export type Reported =
  | { kind: "message"; message: number; author: Someone; body: string }
  | { kind: "person"; person: Someone }
  | { kind: "room" };

/** A dialog about the room, one at a time. */
export type RoomDialog =
  | { kind: "people" }
  | { kind: "reports" }
  | { kind: "log" }
  | { kind: "leave" }
  | { kind: "delete" }
  | { kind: "person"; person: Someone }
  | { kind: "remove_message"; message: number; author: string }
  | { kind: "report"; about: Reported };

/** The room's menu, beside its name. */
export function RoomMenu({
  room,
  trigger,
  onOpen,
}: {
  room: ChatRoom;
  trigger: RefObject<HTMLButtonElement | null>;
  onOpen: (dialog: RoomDialog) => void;
}) {
  return (
    <DropdownMenu
      label={`Room options for ${room.name}`}
      onCloseAutoFocus={(event) => focusOnClose(event, trigger.current)}
      trigger={
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          size="sm"
          className={styles.iconButton}
          aria-label={`Room options for ${room.name}`}
        >
          <Icon icon={MoreHorizontalIcon} />
        </Button>
      }
      items={[
        {
          label: "People",
          icon: <Icon icon={UserMultipleIcon} />,
          onSelect: () => onOpen({ kind: "people" }),
        },
        ...(room.moderates
          ? [
              {
                label: "Reported messages",
                icon: <Icon icon={Flag03Icon} />,
                onSelect: () => onOpen({ kind: "reports" }),
              },
              {
                label: "Moderation log",
                icon: <Icon icon={LegalDocument01Icon} />,
                onSelect: () => onOpen({ kind: "log" }),
              },
            ]
          : []),
        ...(room.owned
          ? []
          : [
              {
                label: "Report room",
                icon: <Icon icon={Flag03Icon} />,
                onSelect: () => onOpen({ kind: "report", about: { kind: "room" } }),
              },
            ]),
        {
          label: "Leave room",
          icon: <Icon icon={Logout03Icon} />,
          separatorBefore: true,
          onSelect: () => onOpen({ kind: "leave" }),
        },
        ...(room.owned
          ? [
              {
                label: "Delete room",
                icon: <Icon icon={Delete02Icon} />,
                destructive: true,
                onSelect: () => onOpen({ kind: "delete" }),
              },
            ]
          : []),
      ]}
    />
  );
}

/** How many messages shown here are reported, beside the menu. Opens them. */
export function ReportedPill({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      className={styles.reportedPill}
      aria-label={`Review ${count} reported ${count === 1 ? "message" : "messages"}`}
      onClick={onOpen}
    >
      <Icon icon={Flag03Icon} size={14} />
      <span aria-hidden>{count}</span>
    </button>
  );
}

/** What the dialogs tell the conversation. */
export type RoomOutcome = {
  /** Something was done to someone. */
  onActed: (person: RoomPerson, action: RoomAction) => void;
  onMessageRemoved: (message: number) => void;
  onBlock: (person: Someone, on: boolean) => void;
  onLeft: () => void;
  onDeleted: () => void;
};

/** The dialog that is open, if any. It keeps what it shows while it leaves. */
export function RoomDialogs({
  room,
  dialog,
  open,
  onOpen,
  onClose,
  returnFocus,
  isBlocked,
  recent,
  ...outcome
}: {
  room: ChatRoom;
  dialog: RoomDialog;
  open: boolean;
  onOpen: (dialog: RoomDialog) => void;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  isBlocked: (person: string) => boolean;
  /** Who wrote lately, for an owner to choose from. */
  recent: readonly Candidate[];
} & RoomOutcome) {
  const opened: OpenedDialog = {
    open,
    onOpenChange: (next) => {
      if (!next) onClose();
    },
    returnFocus,
  };
  switch (dialog.kind) {
    case "people":
      return (
        <ListDialog
          {...opened}
          title="People"
          description={
            room.visibility === "private"
              ? "Everyone in this private room."
              : "Anyone can take part in a public room. These people run it."
          }
        >
          <People room={room} onOpen={onOpen} />
        </ListDialog>
      );
    case "person":
      return (
        <ListDialog {...opened} title={`In ${room.name}`}>
          <PersonCard
            room={room}
            person={dialog.person}
            blocked={isBlocked(dialog.person.id)}
            onOpen={onOpen}
            onBlock={() => {
              onClose();
              outcome.onBlock(dialog.person, !isBlocked(dialog.person.id));
            }}
            onActed={(person, action) => {
              onClose();
              outcome.onActed(person, action);
            }}
          />
        </ListDialog>
      );
    case "reports":
      return (
        <ListDialog
          {...opened}
          title="Reported messages"
          description="People reported these to Dexera. Who did is kept private."
        >
          <Reports room={room} onOpen={onOpen} onRemoved={outcome.onMessageRemoved} />
        </ListDialog>
      );
    case "log":
      return (
        <ListDialog
          {...opened}
          title="Moderation log"
          description="What was done in this room. Nobody can change it, and it is kept for a year."
        >
          <LogList
            load={(before, signal) => fetchRoomLog(room.id, before, signal)}
            empty="Nothing has been done here yet."
          />
        </ListDialog>
      );
    case "leave":
      if (room.owned)
        return (
          <ListDialog
            {...opened}
            title="Before you leave"
            description={`You own ${room.name}. What should become of it?`}
          >
            <OwnerLeaves
              room={room}
              recent={recent}
              onLeft={() => {
                onClose();
                outcome.onLeft();
              }}
              onDeleted={() => {
                onClose();
                outcome.onDeleted();
              }}
            />
          </ListDialog>
        );
      return <LeaveDialog {...opened} room={room} onLeft={outcome.onLeft} />;
    case "delete":
      return (
        <ListDialog {...opened} title={`Delete ${room.name}?`}>
          <Commit
            plan={deletion(room)}
            onDone={() => {
              onClose();
              outcome.onDeleted();
            }}
          />
        </ListDialog>
      );
    case "remove_message":
      return (
        <RemoveMessageDialog
          {...opened}
          room={room}
          {...dialog}
          onRemoved={() => outcome.onMessageRemoved(dialog.message)}
        />
      );
    case "report":
      return (
        <ListDialog
          {...opened}
          title={reportHeading(dialog.about, room)}
          description={`${
            dialog.about.kind === "message" && room.visibility === "private"
              ? "Dexera staff will see this one message and no other in this private room."
              : "Dexera staff will look at it."
          } Nobody you report, and nobody who runs the room, is told it was you.`}
        >
          <ReportForm
            room={room}
            about={dialog.about}
            blocked={
              dialog.about.kind === "message"
                ? isBlocked(dialog.about.author.id)
                : dialog.about.kind === "person" && isBlocked(dialog.about.person.id)
            }
            onBlock={outcome.onBlock}
            onClose={onClose}
          />
        </ListDialog>
      );
  }
}

/** A dialog that shows a list. */
function ListDialog({
  open,
  onOpenChange,
  returnFocus,
  title,
  description,
  children,
}: OpenedDialog & { title: string; description?: string; children: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        {...(description ? { description } : {})}
        // The layer itself takes focus, so it doesn't open with its close button ringed.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
        }}
        onCloseAutoFocus={(event) => focusOnClose(event, returnFocus.current)}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

const reportHeading = (about: Reported, room: ChatRoom) =>
  about.kind === "message"
    ? `Report ${about.author.name}'s message`
    : `Report ${about.kind === "person" ? about.person.name : room.name}`;

/** Everyone the room lists, by what they are and how they stand. Choosing one opens their card. */
function People({ room, onOpen }: { room: ChatRoom; onOpen: (dialog: RoomDialog) => void }) {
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
                    <button
                      type="button"
                      className={list.open}
                      onClick={() => onOpen({ kind: "person", person })}
                    >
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
  onOpen,
  onRemoved,
}: {
  room: ChatRoom;
  onOpen: (dialog: RoomDialog) => void;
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
                      onClick={() =>
                        onOpen({
                          kind: "person",
                          person: { id: report.person_id, name: report.person },
                        })
                      }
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
