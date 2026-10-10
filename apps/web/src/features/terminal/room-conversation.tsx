"use client";

import type { ChatRoom, RoomMessage } from "@dexera/api-client";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useMemo, useRef, useState } from "react";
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
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import { WEB_API } from "@/lib/web-api";
import { failureMessage } from "@/lib/web-client";
import { formatTime } from "./format";
import { type MessageActions, MessageView } from "./room-message";
import { mentionCandidates, messageError, messageText, startsRun, typingLabel } from "./rooms";
import styles from "./rooms.module.css";
import { useRoom } from "./use-room";

/**
 * One room's messages, live, with a composer, under `header` (the room switcher). Messages offer
 * their actions on hover or focus; replying puts a bar over the composer, and who else is typing
 * shows at its top left. `onGone` runs when the room no longer exists or admits the person.
 */
export function RoomConversation({
  room,
  header,
  onGone,
}: {
  room: ChatRoom;
  header: ReactNode;
  onGone: () => void;
}) {
  const chat = useRoom(room.id);
  const [failed, setFailed] = useState<{ text: string; message: string } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [replying, setReplying] = useState<RoomMessage | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const composer = useRef<ChatComposerHandle>(null);
  // The message whose reaction picker is open keeps its toolbar while the pointer crosses others
  // on the way to the picker.
  const pickingRef = useRef<number | null>(null);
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
      setFailed({ text: body, message: failureMessage(error, "Your message wasn't sent.") });
    }
  };

  const actions = useMemo<MessageActions>(() => {
    const failing = (fallback: string) => (error: unknown) =>
      setActionError(failureMessage(error, fallback));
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
      save: (message, body) => edit(message.id, messageText(body)),
      remove: (message) => {
        setActionError(null);
        remove(message.id).catch(failing("The message wasn't deleted."));
      },
      jump: (id) => {
        const target = document.getElementById(`message-${id}`);
        if (!target) return;
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.dataset.flash = "";
        window.setTimeout(() => delete target.dataset.flash, 1_600);
      },
    };
  }, [edit, remove, react]);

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
      <Conversation className={styles.log} aria-label={`Messages in ${room.name}`}>
        {chat.status.kind === "loading" && (
          <div className={styles.center}>
            <TextShimmer>Loading messages</TextShimmer>
          </div>
        )}
        {chat.status.kind === "error" && (
          <div className={styles.center}>
            <Alert tone="danger" title={chat.status.message}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={chat.status.gone ? onGone : chat.retry}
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
                  onClick={() => void chat.loadOlder()}
                >
                  Load earlier messages
                </Button>
              </div>
            )}
            <ol className={styles.messages}>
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
      <div className={styles.composer}>
        {(failed || actionError) && (
          <Alert tone="danger" title={failed?.message ?? actionError ?? ""}>
            {failed ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void send(failed.text)}
              >
                Try again
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="sm" onClick={() => setActionError(null)}>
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
              <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.75} aria-hidden />
            </Button>
          </div>
        )}
        <ChatComposer
          ref={composer}
          layout="stacked"
          allowAttachments={false}
          placeholder={`Message ${room.name}`}
          disabled={!ready}
          people={people}
          onSend={(draft) => {
            // Text the API would refuse stays in the box, with why, to be shortened.
            const body = messageText(draft.text);
            const problem = messageError(body);
            if (problem) {
              setActionError(problem);
              return false;
            }
            void send(body);
          }}
          onTextChange={chat.draftChanged}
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
          className={[styles.composerInput, replying && styles.composerReplying]
            .filter(Boolean)
            .join(" ")}
        />
      </div>
    </div>
  );
}
