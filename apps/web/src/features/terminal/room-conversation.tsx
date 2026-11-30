"use client";

import type { ChatRoom, RoomMessage } from "@dexera/api-client";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation/conversation";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import {
  ChatComposer,
  type ChatComposerHandle,
  TypingDots,
} from "@/components/arc/chat-thread/chat-thread";
import type { MentionPerson } from "@/components/arc/mention-input/mention-input";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { LoadingOverlay } from "@/components/loading/loading";
import { focusFell } from "@/lib/focus";
import { cleanText } from "@/lib/text";
import { formatTime } from "@/lib/time";
import { WEB_API } from "@/lib/web-api";
import { errorCode, failureMessage } from "@/lib/web-client";
import { MessagesSample } from "./loading-samples";
import { type MessageActions, MessageView } from "./room-message";
import {
  MESSAGE_SELECTOR,
  mentionCandidates,
  messageElementId,
  messageError,
  startsRun,
  typingLabel,
} from "./rooms";
import styles from "./rooms.module.css";
import { useRoom } from "./use-room";

/** Said before the limit is met; the API's own words are the same. */
const POSTING_QUICKLY = "You're sending messages quickly. Give the room a moment.";

/**
 * One room's messages, live, with a composer, under `header` (the room switcher). Messages offer
 * their actions on hover or focus; replying puts a bar over the composer, and who else is typing
 * shows at its top left. `onGone` runs when the room no longer exists or admits the person.
 * `returnFocus` (the switcher) takes focus from a control that leaves while the room loads again.
 */
export function RoomConversation({
  room,
  header,
  onGone,
  returnFocus,
}: {
  room: ChatRoom;
  header: ReactNode;
  onGone: () => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const chat = useRoom(room.id);
  const [failed, setFailed] = useState<{ text: string; message: string } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [replying, setReplying] = useState<RoomMessage | null>(null);
  // Sending waits out a limit; what else a limit refuses only says when it works again.
  const sending = useCooldown();
  const acting = useCooldown();
  const draft = useRef("");
  const [actionError, setActionError] = useState<string | null>(null);
  const composer = useRef<ChatComposerHandle>(null);
  // The message whose reaction picker is open keeps its toolbar while the pointer crosses others
  // on the way to the picker.
  const pickingRef = useRef<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  // The earlier messages' button goes with the last page; focus it held goes to the oldest message.
  const olderPressed = useRef(false);
  useEffect(() => {
    if (chat.hasMore || !olderPressed.current) return;
    olderPressed.current = false;
    if (focusFell()) {
      list.current?.querySelector<HTMLElement>(MESSAGE_SELECTOR)?.focus();
    }
  }, [chat.hasMore]);
  // A message the stream removes (deleted by its author, or from another tab) takes with it the
  // states that pointed at it: its toolbar, its open picker, an edit, a reply to it.
  useEffect(() => {
    const present = new Set(chat.messages.map((message) => message.id));
    const gone = (id: number | null | undefined) => id != null && !present.has(id);
    if (gone(pickingRef.current)) {
      pickingRef.current = null;
      setPicking(null);
    }
    if (gone(editing)) setEditing(null);
    if (gone(replying?.id)) setReplying(null);
    if (gone(active)) {
      setActive(null);
      // Focus it held fell to the page; the composer takes it.
      if (focusFell()) composer.current?.focus();
    }
  }, [chat.messages, active, editing, replying]);
  const ready = chat.status.kind === "ready";
  const { send: post, edit, remove, react } = chat;

  /** Posts text that `messageError` accepted; a failure offers to try again. */
  const send = async (body: string, replyTo = replying) => {
    setFailed(null);
    setActionError(null);
    setReplying(null);
    try {
      await post(body, replyTo?.id);
    } catch (error) {
      setReplying(replyTo);
      const repeated = errorCode(error) === "repeated_message";
      if (sending.holdFor(error) || repeated) {
        if (repeated) setActionError(failureMessage(error));
        // What they wrote goes back in the box. If they have written on, it waits beside it.
        if (!draft.current.trim()) return composer.current?.insertText(body);
        if (!repeated) return setFailed({ text: body, message: "Your last message is waiting." });
        return;
      }
      setFailed({ text: body, message: failureMessage(error, "Your message wasn't sent.") });
    }
  };

  const holdActing = acting.holdFor;
  const actions = useMemo<MessageActions>(() => {
    const failing = (fallback: string) => (error: unknown) => {
      if (!holdActing(error)) setActionError(failureMessage(error, fallback));
    };
    return {
      activate: (id) => {
        if (pickingRef.current === null) setActive(id);
      },
      pick: (id) => {
        pickingRef.current = id;
        setPicking(id);
        if (id !== null) setActive(id);
      },
      react: (message, reaction, on) => {
        setActionError(null);
        react(message.id, reaction, on).catch(failing("Your reaction wasn't saved."));
      },
      reply: (message) => {
        setReplying(message);
        composer.current?.focus();
      },
      mention: (message) =>
        composer.current?.mention({ id: message.author.name, name: message.author.name }),
      edit: (message) => setEditing(message?.id ?? null),
      save: (message, body) => edit(message.id, cleanText(body)),
      remove: (message) => {
        setActionError(null);
        // Focus in the message (its delete confirm) goes to the composer once the message goes.
        const held = document
          .getElementById(messageElementId(message.id))
          ?.contains(document.activeElement);
        remove(message.id)
          .then(() => {
            setActive((current) => (current === message.id ? null : current));
            if (held) composer.current?.focus();
          })
          .catch(failing("The message wasn't deleted."));
      },
      jump: (id) => {
        const target = document.getElementById(messageElementId(id));
        if (!target) return;
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.dataset.flash = "";
        window.setTimeout(() => delete target.dataset.flash, 1_600);
      },
    };
  }, [edit, remove, react, holdActing]);

  // Typing @ in the composer suggests whoever is typing and the recent authors, with their pictures.
  const people = useMemo<MentionPerson[]>(
    () =>
      mentionCandidates(chat.messages, chat.typing).map((person) => ({
        id: person.name,
        name: person.name,
        avatar: person.avatar && WEB_API.avatarImage(person.avatar),
        role: person.typing
          ? "Typing"
          : person.lastAt !== undefined
            ? `Last message ${formatTime(person.lastAt)}`
            : undefined,
      })),
    [chat.messages, chat.typing],
  );

  // The newest message is the list's tab stop until another takes focus.
  const focused = active ?? chat.messages.at(-1)?.id;

  return (
    <div className={styles.chat}>
      <div className={styles.header}>
        {header}
        {chat.connection === "reconnecting" && ready && (
          <Badge size="sm" tone="warning">
            Reconnecting
          </Badge>
        )}
      </div>
      <div className={styles.logFrame}>
        <Conversation className={styles.log} aria-label={`Messages in ${room.name}`}>
          {chat.status.kind === "error" && (
            <div className={styles.center}>
              <Alert tone="danger" title={chat.status.message}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (chat.status.kind === "error" && chat.status.gone) return onGone();
                    // The alert leaves as the room loads again, with the composer still off.
                    returnFocus.current?.focus();
                    chat.retry();
                  }}
                >
                  {chat.status.gone ? "Choose another room" : "Try again"}
                </Button>
              </Alert>
            </div>
          )}
          {ready && chat.messages.length === 0 && (
            <div className={styles.center}>
              <p className={styles.muted}>No messages yet. Say hello.</p>
            </div>
          )}
          {ready && chat.messages.length > 0 && (
            <ConversationContent className={styles.logContent}>
              {chat.hasMore && (
                <div className={styles.older}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    loading={chat.loadingOlder}
                    onClick={() => {
                      olderPressed.current = true;
                      void chat.loadOlder();
                    }}
                  >
                    Load earlier messages
                  </Button>
                </div>
              )}
              <ol ref={list} className={styles.messages}>
                {chat.messages.map((message, index) => (
                  <MessageView
                    key={message.id}
                    message={message}
                    first={startsRun(chat.messages[index - 1], message)}
                    active={active === message.id}
                    picking={picking === message.id}
                    editing={editing === message.id}
                    focusable={focused === message.id}
                    actions={actions}
                  />
                ))}
              </ol>
            </ConversationContent>
          )}
          <ConversationScrollButton />
        </Conversation>
        <LoadingOverlay
          loading={chat.status.kind === "loading"}
          label="Loading messages"
          sample={<MessagesSample />}
        />
      </div>
      <div className={styles.composer}>
        <CooldownNotice {...sending} />
        <CooldownNotice {...acting} />
        {(failed || actionError) && (
          <Alert
            tone={sending.cooldown ? "info" : "danger"}
            title={failed?.message ?? actionError ?? ""}
          >
            {failed ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={sending.cooldown !== null}
                focusableWhenDisabled
                onClick={() => {
                  // The alert leaves as the message goes again, so focus goes to the composer.
                  composer.current?.focus();
                  void send(failed.text);
                }}
              >
                Try again
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  composer.current?.focus();
                  setActionError(null);
                }}
              >
                Dismiss
              </Button>
            )}
          </Alert>
        )}
        <p className={styles.typing} aria-live="polite">
          {chat.typing.length > 0 && (
            <>
              <TypingDots />
              <span className={styles.typingText}>{typingLabel(chat.typing)}</span>
            </>
          )}
        </p>
        {replying && (
          <div className={styles.replyBar}>
            <p className={styles.replyBarText}>
              Replying to <span className={styles.author}>{replying.author.name}</span>
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={styles.iconButton}
              aria-label="Cancel reply"
              onClick={() => {
                setReplying(null);
                composer.current?.focus();
              }}
            >
              <Icon icon={Cancel01Icon} size={14} />
            </Button>
          </div>
        )}
        <ChatComposer
          ref={composer}
          layout="stacked"
          allowAttachments={false}
          placeholder={`Message ${room.name}`}
          disabled={!ready}
          held={sending.cooldown !== null}
          people={people}
          onSend={(draft) => {
            // Text the API would refuse stays in the box, with why, to be shortened.
            const body = cleanText(draft.text);
            const problem = messageError(body);
            if (problem) {
              setActionError(problem);
              return false;
            }
            const until = chat.nextPostAt();
            if (until !== null) {
              sending.hold({ message: POSTING_QUICKLY, until });
              return false;
            }
            void send(body);
          }}
          onTextChange={(text) => {
            draft.current = text;
            chat.draftChanged(text);
          }}
          onKeyDown={(event, text) => {
            if (event.key === "Escape" && replying) {
              event.preventDefault();
              setReplying(null);
            } else if (event.key === "ArrowUp" && !text) {
              // As in Discord, the up arrow in an empty box edits the person's last message.
              const last = chat.messages.findLast((message) => message.author.mine);
              if (last) {
                event.preventDefault();
                actions.edit(last);
              }
            }
          }}
          className={styles.composerInput}
        />
      </div>
    </div>
  );
}
