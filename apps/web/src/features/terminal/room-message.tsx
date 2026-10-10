"use client";

import { REACTIONS, type Reaction, type RoomMessage } from "@dexera/api-client";
import {
  ArrowTurnBackwardIcon,
  AtIcon,
  Copy01Icon,
  PencilEdit02Icon,
  SmilePlusIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import {
  FloatingButtonGroup,
  type FloatingButtonGroupItem,
} from "@/components/arc/floating-button-group/floating-button-group";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/arc/popover/popover";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import { avatarSrc } from "@/lib/account";
import { failureMessage } from "@/lib/web-client";
import { formatTime } from "./format";
import { messageError, REACTION_EMOJI, REACTION_NAMES } from "./rooms";
import styles from "./rooms.module.css";

const icon = (glyph: typeof Copy01Icon) => (
  <HugeiconsIcon icon={glyph} size={16} strokeWidth={1.75} aria-hidden />
);

/** What a message can ask of the conversation around it. */
export type MessageActions = {
  /** The message the pointer or focus is on, which shows its toolbar; null for none. */
  activate: (id: number | null) => void;
  /** Opens or closes the reaction picker of the message. */
  pick: (id: number | null) => void;
  react: (message: RoomMessage, reaction: Reaction, on: boolean) => void;
  reply: (message: RoomMessage) => void;
  mention: (message: RoomMessage) => void;
  /** Opens the field on the person's own message, or closes it (null). */
  edit: (message: RoomMessage | null) => void;
  /** Saves the edited text; rejecting rolls the message back. */
  save: (message: RoomMessage, body: string) => Promise<void>;
  /** Deletes the person's message, once they have confirmed it. */
  remove: (message: RoomMessage) => void;
  /** Scrolls to a message shown in the list. */
  jump: (id: number) => void;
};

/**
 * One message, laid out like Discord's: every message on the left without a bubble. The first of
 * a run by one author carries their picture (initials when they have none), username and time;
 * the rest sit under it, their time shown in the picture's column on hover. A reply shows the
 * message it answers above it, and reactions sit under the text. Hovering or focusing it shows
 * its actions: reacting, replying and copying for anyone, mentioning the author for others,
 * editing and deleting for its author.
 */
export function MessageView({
  message,
  first,
  active,
  picking,
  editing,
  focusable,
  actions,
}: {
  message: RoomMessage;
  first: boolean;
  active: boolean;
  picking: boolean;
  editing: boolean;
  /** The one message in the list's tab order; arrow keys move between messages. */
  focusable: boolean;
  actions: MessageActions;
}) {
  const { author } = message;
  const sent = new Date(message.sent_at_ms).toISOString();
  const time = formatTime(message.sent_at_ms);
  const editedAt = message.edited_at_ms ?? null;
  const edited = editedAt !== null && (
    <span className={styles.edited} title={`Edited ${new Date(editedAt).toLocaleString()}`}>
      {" "}
      (edited)
    </span>
  );
  const id = message.id;

  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType !== "touch") actions.activate(id);
  };
  const onPointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== "touch" && !picking) actions.activate(null);
  };
  // Touch has no hover: a tap shows the toolbar.
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerType === "touch") actions.activate(id);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.target !== event.currentTarget) return;
    const next =
      event.key === "ArrowUp"
        ? event.currentTarget.previousElementSibling
        : event.key === "ArrowDown"
          ? event.currentTarget.nextElementSibling
          : null;
    if (next instanceof HTMLElement) {
      event.preventDefault();
      next.focus();
    }
  };

  return (
    <li
      id={`message-${id}`}
      className={[styles.message, first && styles.first, message.reply && styles.replying]
        .filter(Boolean)
        .join(" ")}
      data-active={active || undefined}
      data-mine={author.mine || undefined}
      tabIndex={focusable ? 0 : -1}
      onPointerEnter={onPointerEnter}
      onPointerMove={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerUp={onPointerUp}
      onFocus={() => actions.activate(id)}
      onBlur={(event) => {
        // Focus leaving for the composer, say, keeps the toolbar while the pointer is still here.
        const { currentTarget, relatedTarget } = event;
        if (picking || currentTarget.contains(relatedTarget) || currentTarget.matches(":hover")) {
          return;
        }
        actions.activate(null);
      }}
      onKeyDown={onKeyDown}
    >
      {message.reply && <ReplyPreview reply={message.reply} onJump={actions.jump} />}
      {first ? (
        <>
          <Avatar
            name={author.name}
            size="md"
            className={styles.avatar}
            {...avatarSrc(author.avatar)}
          />
          <p className={styles.meta}>
            <span className={styles.author}>{author.name}</span>
            {author.mine && <span className={styles.srOnly}> (you)</span>}
            <time className={styles.time} dateTime={sent}>
              {time}
            </time>
          </p>
        </>
      ) : (
        <time className={styles.gutterTime} dateTime={sent}>
          <span className={styles.srOnly}>
            {author.name}
            {author.mine && " (you)"},{" "}
          </span>
          {time}
        </time>
      )}
      {author.mine ? (
        // The person's own text turns into the field in place, so nothing around it moves.
        <InlineEdit
          className={styles.bodyEdit}
          value={message.body}
          label="Message"
          variant="body"
          as="p"
          multiline
          clickToEdit={false}
          actions="hint"
          editing={editing}
          onEditingChange={(open) => actions.edit(open ? message : null)}
          validate={messageError}
          failureReason={(error) => failureMessage(error, "Your edit wasn't saved.")}
          onSave={(body) => actions.save(message, body)}
          render={(text) => (
            <>
              <MessageText text={text} />
              {edited}
            </>
          )}
        />
      ) : (
        <p className={styles.body}>
          <MessageText text={message.body} />
          {edited}
        </p>
      )}
      {message.reactions.length > 0 && (
        <ul className={styles.reactions} aria-label="Reactions">
          {message.reactions.map((item) => (
            <li key={item.reaction}>
              <button
                type="button"
                className={styles.reaction}
                aria-pressed={item.mine}
                aria-label={`${REACTION_NAMES[item.reaction]}, ${item.count} ${
                  item.count === 1 ? "reaction" : "reactions"
                }${item.mine ? ", including yours" : ""}`}
                onClick={() => actions.react(message, item.reaction, !item.mine)}
              >
                <span aria-hidden>{REACTION_EMOJI[item.reaction]}</span>
                <span aria-hidden className={styles.reactionCount}>
                  {item.count}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {active && !editing && (
        <MessageToolbar message={message} picking={picking} actions={actions} />
      )}
    </li>
  );
}

/** Plain text, with `@username` mentions set apart. Never rendered as HTML. */
function MessageText({ text }: { text: string }) {
  const parts = text.split(/(@[A-Za-z0-9_]{3,20})\b/);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          // Parts alternate between text and mentions and never reorder, so the index keys them.
          <span key={index} className={styles.mention}>
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The message a reply answers, above the reply: who wrote it and how it starts. */
function ReplyPreview({
  reply,
  onJump,
}: {
  reply: NonNullable<RoomMessage["reply"]>;
  onJump: (id: number) => void;
}) {
  // A reply outlives the message it answers, which then has no excerpt.
  const excerpt = reply.excerpt ?? null;
  return (
    <div className={styles.replyLine}>
      <span className={styles.replySpine} aria-hidden />
      <button
        type="button"
        className={styles.replyButton}
        disabled={excerpt === null}
        onClick={() => onJump(reply.id)}
      >
        <span className={styles.srOnly}>Replying to </span>
        <span className={styles.replyAuthor}>@{reply.author.name}</span>
        <span className={styles.replyExcerpt}>{excerpt ?? "The original message was deleted"}</span>
      </button>
    </div>
  );
}

/**
 * The actions over a hovered or focused message, in Arc's floating button group: reacting,
 * replying and copying for everyone; mentioning the author on someone else's message; editing
 * and deleting the person's own.
 */
function MessageToolbar({
  message,
  picking,
  actions,
}: {
  message: RoomMessage;
  picking: boolean;
  actions: MessageActions;
}) {
  const [copied, setCopied] = useState(false);
  const tray = useRef<HTMLDivElement>(null);
  const mine = message.author.mine;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    void navigator.clipboard
      ?.writeText(message.body)
      .then(() => setCopied(true))
      .catch(() => {});
  };

  const items: FloatingButtonGroupItem[] = [
    {
      id: "react",
      label: "Add reaction",
      icon: icon(SmilePlusIcon),
      iconOnly: true,
      pressed: picking,
      onSelect: () => actions.pick(picking ? null : message.id),
    },
    {
      id: "reply",
      label: "Reply",
      icon: icon(ArrowTurnBackwardIcon),
      iconOnly: true,
      onSelect: () => actions.reply(message),
    },
    mine
      ? {
          id: "edit",
          label: "Edit",
          icon: icon(PencilEdit02Icon),
          iconOnly: true,
          onSelect: () => actions.edit(message),
        }
      : {
          id: "mention",
          label: `Mention ${message.author.name}`,
          icon: icon(AtIcon),
          iconOnly: true,
          onSelect: () => actions.mention(message),
        },
    {
      id: "copy",
      label: copied ? "Copied" : "Copy text",
      reserveLabels: ["Copy text", "Copied"],
      icon: icon(copied ? Tick02Icon : Copy01Icon),
      iconOnly: true,
      onSelect: copy,
    },
  ];

  return (
    <Popover
      open={picking}
      onOpenChange={(open) => {
        if (!open) actions.pick(null);
      }}
    >
      <PopoverAnchor asChild>
        <div ref={tray} className={styles.actions}>
          <FloatingButtonGroup
            label={`Actions for ${message.author.name}'s message`}
            variant="floating"
            size="sm"
            items={items}
          />
          {mine && (
            // Deleting asks in place: the bin opens a confirm and a cancel beside it.
            <DeleteButton
              size="md"
              variant="floating"
              label="Delete"
              confirmLabel="Delete for everyone"
              onConfirm={() => actions.remove(message)}
            />
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        align="end"
        className={styles.picker}
        aria-label="Add reaction"
        onCloseAutoFocus={(event) => {
          // Back to the toolbar, which the message keeps while it has focus.
          event.preventDefault();
          tray.current?.querySelector<HTMLElement>("button")?.focus();
        }}
      >
        <ReactionPicker
          message={message}
          onPick={(reaction, on) => {
            actions.react(message, reaction, on);
            actions.pick(null);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The reactions to choose from, in a row: arrow keys move between them. */
function ReactionPicker({
  message,
  onPick,
}: {
  message: RoomMessage;
  onPick: (reaction: Reaction, on: boolean) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };
  return (
    <div className={styles.pickerRow} role="group" aria-label="Reactions" onKeyDown={onKeyDown}>
      {REACTIONS.map((reaction) => {
        const mine = message.reactions.some((item) => item.reaction === reaction && item.mine);
        return (
          <button
            key={reaction}
            type="button"
            className={styles.emoji}
            aria-label={REACTION_NAMES[reaction]}
            aria-pressed={mine}
            onClick={() => onPick(reaction, !mine)}
          >
            <span aria-hidden>{REACTION_EMOJI[reaction]}</span>
          </button>
        );
      })}
    </div>
  );
}
