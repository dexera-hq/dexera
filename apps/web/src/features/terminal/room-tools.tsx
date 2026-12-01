"use client";

import {
  type AccountId,
  API_LIMITS,
  type ChatRoom,
  type Report,
  type ReportReason,
  type RoomAction,
  type RoomPerson,
} from "@dexera/api-client";
import {
  Delete02Icon,
  Flag03Icon,
  LegalDocument01Icon,
  Logout03Icon,
  MoreHorizontalIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { type ReactNode, type RefObject, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { FormDialog, type OpenedDialog } from "@/components/form-dialog/form-dialog";
import { Icon } from "@/components/icon/icon";
import { ACTION_NAMES, REASONS, reasonLabel, TIME_OUTS } from "@/components/moderation/copy";
import { FetchedView } from "@/components/moderation/fetched-view";
import { LogList } from "@/components/moderation/log-list";
import list from "@/components/moderation/moderation.module.css";
import { avatarSrc } from "@/lib/account";
import { focusOnClose } from "@/lib/focus";
import { leaveIfSignedOut } from "@/lib/login";
import { overLimit } from "@/lib/text";
import { formatMoment } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import {
  deleteRoom,
  fetchPeople,
  fetchPerson,
  fetchRoomLog,
  fetchRoomReports,
  fileReport,
  leaveRoom,
  moderate,
  removeMessage,
} from "./api";
import styles from "./rooms.module.css";

/** Someone, as much of them as a dialog names. */
export type Someone = { id: AccountId; name: string };

/** What a report is about. */
export type Reported =
  | { kind: "message"; message: number; author: string }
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
  | { kind: "act"; person: Someone; action: RoomAction }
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

/** What the dialogs tell the conversation. */
export type RoomOutcome = {
  /** Something was done to someone. */
  onActed: (person: RoomPerson, action: RoomAction) => void;
  onMessageRemoved: (message: number) => void;
  onReported: () => void;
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
  ...outcome
}: {
  room: ChatRoom;
  dialog: RoomDialog;
  open: boolean;
  onOpen: (dialog: RoomDialog) => void;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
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
          <People room={room} onOpen={onOpen} onActed={outcome.onActed} />
        </ListDialog>
      );
    case "person":
      return (
        <ListDialog {...opened} title={dialog.person.name}>
          <Person
            room={room}
            person={dialog.person}
            onOpen={onOpen}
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
          <Reports room={room} onOpen={onOpen} />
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
      return <LeaveDialog {...opened} room={room} onOpen={onOpen} onLeft={outcome.onLeft} />;
    case "delete":
      return (
        <FormDialog
          {...opened}
          title={`Delete ${room.name}?`}
          description="The room and every message in it go, for everyone. This can't be undone."
          submit="Delete room"
          destructive
          fieldOf={{}}
          validate={() => ({})}
          action={() => deleteRoom(room.id)}
          onDone={outcome.onDeleted}
        />
      );
    case "act":
      return <ActDialog {...opened} room={room} {...dialog} onActed={outcome.onActed} />;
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
        <ReportDialog
          {...opened}
          room={room}
          about={dialog.about}
          onReported={outcome.onReported}
        />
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
        onCloseAutoFocus={(event) => focusOnClose(event, returnFocus.current)}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** The actions done at once: each is taken back as easily as it is done. */
const AT_ONCE: readonly RoomAction[] = ["end_time_out", "readmit"];

/** The actions on people, with what deciding them says. */
const CONSEQUENCE: Partial<
  Record<RoomAction, { title: (name: string) => string; text: string; danger: boolean }>
> = {
  time_out: {
    title: (name) => `Time out ${name}?`,
    text: "They can read the room, and can't post, edit, react or type until it ends.",
    danger: false,
  },
  remove: {
    title: (name) => `Remove ${name} from the room?`,
    text: "They lose the room at once and can't come back until a moderator lets them in.",
    danger: true,
  },
  ban: {
    title: (name) => `Ban ${name} from the room?`,
    text: "They lose the room at once. Only its owner or Dexera staff can let them back in.",
    danger: true,
  },
  make_moderator: {
    title: (name) => `Make ${name} a moderator?`,
    text: "They can delete messages, time out, remove and ban members, and see reports and the log.",
    danger: false,
  },
  unmake_moderator: {
    title: (name) => `Remove ${name} as moderator?`,
    text: "They stay in the room as a member.",
    danger: false,
  },
  transfer: {
    title: (name) => `Give ${name} the room?`,
    text: "They become its owner and you become a member. Only they can give it back.",
    danger: true,
  },
};

/** The actions of a person, most drastic last. Messages are deleted from the message itself. */
const actionsOf = (person: RoomPerson) =>
  person.actions.filter((action) => action !== "delete_message");

/** What someone is and how they stand, beside their name. */
function Standing({ person }: { person: RoomPerson }) {
  return (
    <>
      {person.role !== "member" && (
        <Badge size="sm">{person.role === "owner" ? "Owner" : "Moderator"}</Badge>
      )}
      {person.staff && (
        <Badge size="sm" tone="info">
          Dexera staff
        </Badge>
      )}
      {person.timed_out_until_ms != null && (
        <Badge size="sm" tone="warning">
          Timed out
        </Badge>
      )}
      {person.shut_out && (
        <Badge size="sm" tone="danger">
          {person.shut_out === "banned" ? "Banned" : "Removed"}
        </Badge>
      )}
    </>
  );
}

/** Runs an action that needs no confirmation, one at a time, and says why one failed. */
function useActing(room: ChatRoom, onActed: RoomOutcome["onActed"]) {
  const [pending, setPending] = useState<RoomAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const act = async (person: Someone, action: RoomAction) => {
    if (pending) return false;
    setPending(action);
    setProblem(null);
    try {
      onActed(await moderate(room.id, person.id, { action }), action);
      return true;
    } catch (error) {
      if (!leaveIfSignedOut(error)) setProblem(failureMessage(error, "That wasn't done."));
      return false;
    } finally {
      setPending(null);
    }
  };
  return { pending, problem, act };
}

function People({
  room,
  onOpen,
  onActed,
}: {
  room: ChatRoom;
  onOpen: (dialog: RoomDialog) => void;
  onActed: RoomOutcome["onActed"];
}) {
  const { state, reload } = useFetched(
    (signal) => fetchPeople(room.id, signal),
    "The room's people could not load.",
  );
  const { problem, act } = useActing(room, onActed);
  return (
    <FetchedView state={state} label="Loading people" onRetry={reload}>
      {({ people }) => (
        <>
          {problem && (
            <p className={list.empty} role="alert">
              {problem}
            </p>
          )}
          <ul className={list.list} aria-label="People">
            {people.map((person) => (
              <li key={person.id} className={list.row}>
                <Avatar name={person.name} {...avatarSrc(person.avatar)} />
                <div className={list.text}>
                  <p className={list.name}>
                    {person.name}
                    {person.you && <span className={list.detail}>You</span>}
                    <Standing person={person} />
                  </p>
                  {person.timed_out_until_ms != null && (
                    <p className={list.detail}>Until {formatMoment(person.timed_out_until_ms)}</p>
                  )}
                </div>
                {!person.you && (
                  <DropdownMenu
                    label={`Options for ${person.name}`}
                    trigger={
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={styles.iconButton}
                        aria-label={`Options for ${person.name}`}
                      >
                        <Icon icon={MoreHorizontalIcon} />
                      </Button>
                    }
                    items={[
                      ...actionsOf(person).map((action) => ({
                        label: ACTION_NAMES[action],
                        destructive: CONSEQUENCE[action]?.danger ?? false,
                        onSelect: () =>
                          AT_ONCE.includes(action)
                            ? void act(person, action).then((done) => done && reload())
                            : onOpen({ kind: "act", person, action }),
                      })),
                      {
                        label: `Report ${person.name}`,
                        separatorBefore: person.actions.length > 0,
                        onSelect: () =>
                          onOpen({ kind: "report", about: { kind: "person", person } }),
                      },
                    ]}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </FetchedView>
  );
}

/** One person, with a button for each thing that can be done to them here. */
function Person({
  room,
  person: { id, name },
  onOpen,
  onActed,
}: {
  room: ChatRoom;
  person: Someone;
  onOpen: (dialog: RoomDialog) => void;
  onActed: RoomOutcome["onActed"];
}) {
  const { state, reload } = useFetched(
    (signal) => fetchPerson(room.id, id, signal),
    "They could not load.",
  );
  const { pending, problem, act } = useActing(room, onActed);
  return (
    <FetchedView state={state} label={`Loading ${name}`} onRetry={reload}>
      {(person) => (
        <div className={list.stack}>
          <div className={list.badges}>
            <Standing person={person} />
            {person.timed_out_until_ms != null && (
              <span className={list.detail}>Until {formatMoment(person.timed_out_until_ms)}</span>
            )}
          </div>
          {actionsOf(person).length === 0 && (
            <p className={list.detail}>There is nothing you can do to them here.</p>
          )}
          {problem && (
            <p className={list.detail} role="alert">
              {problem}
            </p>
          )}
          <div className={list.buttons}>
            {actionsOf(person).map((action) => (
              <Button
                key={action}
                type="button"
                size="sm"
                variant={CONSEQUENCE[action]?.danger ? "danger" : "secondary"}
                loading={pending === action}
                onClick={() =>
                  AT_ONCE.includes(action)
                    ? void act(person, action)
                    : onOpen({ kind: "act", person, action })
                }
              >
                {ACTION_NAMES[action]}
              </Button>
            ))}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onOpen({ kind: "report", about: { kind: "person", person } })}
            >
              Report
            </Button>
          </div>
        </div>
      )}
    </FetchedView>
  );
}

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

/** Confirms something done to someone, with what it means and why. */
function ActDialog({
  room,
  person,
  action,
  onActed,
  ...opened
}: OpenedDialog & {
  room: ChatRoom;
  person: Someone;
  action: RoomAction;
  onActed: RoomOutcome["onActed"];
}) {
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState<string>(TIME_OUTS[1].value);
  const copy = CONSEQUENCE[action];
  return (
    <FormDialog
      {...opened}
      title={copy?.title(person.name) ?? ACTION_NAMES[action]}
      description={copy?.text ?? ""}
      submit={ACTION_NAMES[action]}
      destructive={copy?.danger ?? false}
      fieldOf={{}}
      validate={() => reasonProblem(reason)}
      action={() =>
        moderate(room.id, person.id, {
          action,
          reason,
          ...(action === "time_out" ? { minutes: Number(minutes) } : {}),
        })
      }
      onDone={(done) => onActed(done, action)}
    >
      {(errors) => (
        <>
          {action === "time_out" && (
            <Select
              label="For how long"
              options={TIME_OUTS}
              value={minutes}
              onValueChange={setMinutes}
            />
          )}
          <ReasonInput value={reason} onChange={setReason} error={errors.note} />
        </>
      )}
    </FormDialog>
  );
}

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

/** Reports something to Dexera. */
function ReportDialog({
  room,
  about,
  onReported,
  ...opened
}: OpenedDialog & { room: ChatRoom; about: Reported; onReported: () => void }) {
  const [reason, setReason] = useState<ReportReason>("spam");
  const [note, setNote] = useState("");
  const title =
    about.kind === "message"
      ? `Report ${about.author}'s message`
      : about.kind === "person"
        ? `Report ${about.person.name}`
        : `Report ${room.name}`;
  const shared =
    about.kind === "message" && room.visibility === "private"
      ? "Dexera staff will see this one message and no other in this private room."
      : "Dexera staff will look at it.";
  return (
    <FormDialog
      {...opened}
      title={title}
      description={`${shared} Nobody you report, and nobody who runs the room, is told it was you.`}
      submit="Send report"
      fieldOf={{}}
      validate={() => {
        const problem = overLimit(note, API_LIMITS.report_note_chars);
        return problem ? { note: problem } : {};
      }}
      action={() =>
        fileReport({
          room: room.id,
          reason,
          ...(note.trim() ? { note } : {}),
          ...(about.kind === "message"
            ? { kind: "message", message: about.message }
            : about.kind === "person"
              ? { kind: "person", person: about.person.id }
              : { kind: "room" }),
        })
      }
      onDone={onReported}
    >
      {(errors) => (
        <>
          <Select
            label="What's wrong"
            options={REASONS}
            value={reason}
            onValueChange={(next) => {
              const chosen = REASONS.find(({ value }) => value === next);
              if (chosen) setReason(chosen.value);
            }}
          />
          <Input
            label="Anything to add (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={API_LIMITS.report_note_chars * 2}
            autoComplete="off"
            {...(errors.note ? { error: errors.note } : {})}
          />
        </>
      )}
    </FormDialog>
  );
}

/** Leaving. An owner chooses first what becomes of the room. */
function LeaveDialog({
  room,
  onOpen,
  onLeft,
  ...opened
}: OpenedDialog & {
  room: ChatRoom;
  onOpen: (dialog: RoomDialog) => void;
  onLeft: () => void;
}) {
  if (room.owned) {
    return (
      <ListDialog
        {...opened}
        title="You own this room"
        description={`Before you leave ${room.name}, give it to someone or delete it. Giving it away keeps every message.`}
      >
        <div className={list.stack}>
          {room.visibility === "public" && (
            <p className={list.detail}>
              To give it to someone who isn't a moderator, choose Moderate from one of their
              messages.
            </p>
          )}
          <div className={list.buttons}>
            <Button type="button" size="sm" onClick={() => onOpen({ kind: "people" })}>
              Choose a new owner
            </Button>
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={() => onOpen({ kind: "delete" })}
            >
              Delete the room
            </Button>
          </div>
        </div>
      </ListDialog>
    );
  }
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

/** Open reports of messages here, with what can be done about each. */
function Reports({ room, onOpen }: { room: ChatRoom; onOpen: (dialog: RoomDialog) => void }) {
  const { state, reload } = useFetched(
    (signal) => fetchRoomReports(room.id, signal),
    "Reports could not load.",
  );
  return (
    <FetchedView state={state} label="Loading reports" onRetry={reload}>
      {({ reports, has_more }) =>
        reports.length === 0 ? (
          <p className={list.empty}>No open reports.</p>
        ) : (
          <>
            <ul className={list.list} aria-label="Reported messages">
              {reports.map((report) => (
                <ReportedMessage key={report.id} report={report} onOpen={onOpen} />
              ))}
            </ul>
            {has_more && <p className={list.empty}>Only the newest reports are shown.</p>}
          </>
        )
      }
    </FetchedView>
  );
}

function ReportedMessage({
  report,
  onOpen,
}: {
  report: Report;
  onOpen: (dialog: RoomDialog) => void;
}) {
  const person = { id: report.person_id, name: report.person };
  const { message } = report;
  return (
    <li className={list.report}>
      <p className={list.name}>
        {report.person}
        {report.reasons.map((reason) => (
          <Badge key={reason} size="sm" tone="warning">
            {reasonLabel(reason)}
          </Badge>
        ))}
      </p>
      <blockquote className={list.quote}>{report.body}</blockquote>
      <p className={list.detail}>
        {report.reports === 1 ? "Reported once" : `Reported by ${report.reports} people`}
        {report.message_there ? "" : ", and already deleted"}
      </p>
      <div className={list.buttons}>
        {report.message_there && message != null && (
          <Button
            type="button"
            size="sm"
            variant="danger"
            onClick={() => onOpen({ kind: "remove_message", message, author: report.person })}
          >
            Delete message
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => onOpen({ kind: "person", person })}
        >
          Moderate {report.person}
        </Button>
      </div>
    </li>
  );
}
