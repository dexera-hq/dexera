"use client";

import {
  API_RATE_LIMITS,
  type ChatRoom,
  type Instrument,
  type InstrumentId,
  type RoomAction,
  type RoomActionRequest,
  type RoomMessage,
} from "@dexera/api-client";
import { AtIcon, Cancel01Icon, HashtagIcon, SquareLock02Icon } from "@hugeicons/core-free-icons";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  ChatComposerTool,
  TypingDots,
} from "@/components/arc/chat-thread/chat-thread";
import type {
  MentionChannel,
  MentionMarket,
  MentionPerson,
} from "@/components/arc/mention-input/mention-input";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { LoadingOverlay } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import type { Someone } from "@/components/moderation/person";
import { useOutcome } from "@/components/outcome/use-outcome";
import { setBlocked } from "@/lib/chat-api";
import { focusFell } from "@/lib/focus";
import { isDelisted, type MarketCatalog, marketName } from "@/lib/market-format";
import { cleanText } from "@/lib/text";
import { formatTime } from "@/lib/time";
import { useDeadline } from "@/lib/use-deadline";
import { useOpened } from "@/lib/use-opened";
import { WEB_API } from "@/lib/web-api";
import { errorCode, failureMessage } from "@/lib/web-client";
import { moderate, removeMessage, returnToRoom } from "./api";
import { MessagesSample } from "./loading-samples";
import { detectMarketKeywords, type MarketSuggestion, readableText, serializeDraft } from "./pings";
import { type MentionedPerson, type MessageActions, MessageView } from "./room-message";
import { RoomDialogs } from "./room-steps";
import { ReportedPill, type RoomDialog, RoomMenu } from "./room-tools";
import {
  MESSAGE_SELECTOR,
  mentionCandidates,
  messageElementId,
  messageError,
  recentAuthors,
  startsRun,
  typingLabel,
} from "./rooms";
import styles from "./rooms.module.css";
import { TimedOut } from "./timed-out";
import { useRoom } from "./use-room";

/** What takes an action back, for its toast, and what that one says. */
const UNDO: Partial<Record<RoomAction, RoomActionRequest>> = {
  time_out: { action: "end_time_out" },
  remove: { action: "readmit" },
  ban: { action: "readmit" },
  make_moderator: { action: "unmake_moderator" },
  unmake_moderator: { action: "make_moderator" },
};

const ACTED: Record<RoomAction, (name: string) => string> = {
  delete_message: () => "Message deleted",
  time_out: (name) => `${name} is timed out`,
  end_time_out: (name) => `${name} can take part again`,
  remove: (name) => `${name} was removed`,
  ban: (name) => `${name} is banned`,
  readmit: (name) => `${name} may come back`,
  make_moderator: (name) => `${name} is a moderator`,
  unmake_moderator: (name) => `${name} is no longer a moderator`,
  transfer: (name) => `${name} owns the room now`,
};

/**
 * One room's messages, live, with a composer, under `header` (the room switcher). Messages offer
 * their actions on hover or focus; replying puts a bar over the composer, and who else is typing
 * shows at its top left. `onGone` runs when the room no longer exists or admits the person.
 * `returnFocus` (the switcher) takes focus from a control that leaves while the room loads again.
 */
export function RoomConversation({
  room,
  rooms,
  catalog,
  onSelectInstrument,
  onOpenRoom,
  header,
  onGone,
  returnFocus,
  onRoom,
  onLeft,
  onDeleted,
}: {
  room: ChatRoom;
  /** The rooms the person can open: `#` suggests them, and channel pings to them carry their name. */
  rooms: readonly ChatRoom[];
  catalog: MarketCatalog;
  onSelectInstrument: (id: InstrumentId) => void;
  /** Opens a room a channel ping names. */
  onOpenRoom: (room: ChatRoom) => void;
  header: ReactNode;
  onGone: () => void;
  /** What the person may do here changed. */
  onRoom: (room: ChatRoom) => void;
  /** They left. An undo brings the room back through `onRoom`. */
  onLeft: (room: ChatRoom) => void;
  onDeleted: (room: ChatRoom) => void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const chat = useRoom(room.id, onRoom);
  const { done, failed: refused } = useOutcome();
  const menu = useRef<HTMLButtonElement>(null);
  // Where focus goes as a dialog closes: to the message it is about, or the room's menu.
  const opener = useRef<HTMLElement | null>(null);
  const { opened: dialog, show, close } = useOpened<RoomDialog>();
  const openDialog = useCallback(
    (shown: RoomDialog, from?: RoomMessage) => {
      if (from) opener.current = document.getElementById(messageElementId(from.id));
      show(shown);
    },
    [show],
  );
  // A timeout ends by itself.
  const timedOutUntil = room.timed_out_until_ms ?? null;
  const [, setEnded] = useState<number | null>(null);
  useDeadline(timedOutUntil, () => setEnded(timedOutUntil));
  const timedOut = timedOutUntil !== null && timedOutUntil > Date.now();
  const [failed, setFailed] = useState<{ text: string; message: string } | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [replying, setReplying] = useState<RoomMessage | null>(null);
  // Sending waits out a limit; what else a limit refuses only says when it works again.
  const sending = useCooldown();
  const acting = useCooldown();
  const draft = useRef("");
  const [draftText, setDraftText] = useState("");
  const [dismissedPings, setDismissedPings] = useState<Set<string>>(() => new Set());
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
  const { send: post, edit, remove, react, showBlocked, drop } = chat;
  const roomId = room.id;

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
        if (!draft.current.trim()) {
          return composer.current?.insertText(readableText(body, rooms, { hidden: null }));
        }
        if (!repeated) return setFailed({ text: body, message: "Your last message is waiting." });
        return;
      }
      setFailed({ text: body, message: failureMessage(error, "Your message wasn't sent.") });
    }
  };

  const holdActing = acting.holdFor;

  const block = useCallback(
    async (person: Someone, on: boolean) => {
      const put = async (blocked: boolean) => {
        await setBlocked(person.id, blocked);
        showBlocked(person.id, blocked);
      };
      const said = (blocked: boolean) => `You ${blocked ? "blocked" : "unblocked"} ${person.name}`;
      try {
        await put(on);
      } catch (error) {
        return refused(error);
      }
      done(said(on), on ? () => put(false).then(() => void done(said(false))) : undefined);
    },
    [showBlocked, done, refused],
  );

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
      hold: (id) => {
        pickingRef.current = id;
        if (id !== null) setActive(id);
      },
      report: (message) =>
        openDialog(
          {
            kind: "report",
            about: {
              kind: "message",
              message: message.id,
              author: message.author,
              body: message.body,
              sentAt: message.sent_at_ms,
            },
          },
          message,
        ),
      block: (message, on) => void block(message.author, on),
      moderate: (message) =>
        openDialog(
          { kind: "remove_message", message: message.id, author: message.author.name },
          message,
        ),
      person: (message) => openDialog({ kind: "person", person: message.author }, message),
      removeFor: (message) => {
        setActionError(null);
        removeMessage(roomId, message.id).then(() => {
          drop(message.id);
          composer.current?.focus();
        }, failing("The message wasn't deleted."));
      },
      jump: (id) => {
        const target = document.getElementById(messageElementId(id));
        if (!target) return;
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.dataset.flash = "";
        window.setTimeout(() => delete target.dataset.flash, 1_600);
      },
      selectMarket: onSelectInstrument,
      openRoom: onOpenRoom,
    };
  }, [
    edit,
    remove,
    react,
    holdActing,
    openDialog,
    block,
    drop,
    roomId,
    onSelectInstrument,
    onOpenRoom,
  ]);

  const marketSuggestions = useMemo(
    () => detectMarketKeywords(draftText, catalog.instruments, dismissedPings),
    [draftText, catalog.instruments, dismissedPings],
  );

  // The newest token named in the draft is offered once, in the composer's toolbar.
  const hint = marketSuggestions.at(-1);

  const acceptMarketPing = useCallback((suggestion: MarketSuggestion, market: Instrument) => {
    composer.current?.mentionRange(suggestion.start, suggestion.end, {
      kind: "market",
      id: market.id,
      label: market.id,
    });
  }, []);

  const dismissMarketPing = useCallback((suggestion: MarketSuggestion) => {
    setDismissedPings((current) => new Set(current).add(suggestion.base));
    composer.current?.focus();
  }, []);

  // Typing $ suggests markets: those pinged in the room lately first, then perpetuals, then spot.
  const markets = useMemo<MentionMarket[]>(() => {
    const recent = new Map<InstrumentId, number>();
    chat.messages.forEach((message, index) => {
      for (const ping of message.pings) recent.set(ping.instrument, index);
    });
    return catalog.instruments
      .filter((instrument) => !isDelisted(catalog, instrument.id))
      .map((instrument, index) => ({ instrument, index }))
      .sort(
        (a, b) =>
          (recent.get(b.instrument.id) ?? -1) - (recent.get(a.instrument.id) ?? -1) ||
          Number(a.instrument.kind === "spot") - Number(b.instrument.kind === "spot") ||
          a.index - b.index,
      )
      .map(({ instrument }) => ({
        id: instrument.id,
        name: instrument.id,
        title: instrument.name,
        keywords: `${instrument.base} ${instrument.name}`,
        tag: instrument.kind === "perpetual" ? "Perp" : "Spot",
        icon: <MarketLogo market={instrument.id} size={20} />,
        tokenIcon: (
          <span className={styles.tokenLogo}>
            <MarketLogo market={instrument.id} size={16} />
          </span>
        ),
      }));
  }, [catalog, chat.messages]);

  // Typing # suggests every room the person can open; private ones carry a lock.
  const channels = useMemo<MentionChannel[]>(
    () =>
      rooms.map((item) => ({
        id: item.id,
        name: item.name,
        tokenIcon: (
          <Icon
            icon={item.visibility === "private" ? SquareLock02Icon : HashtagIcon}
            size={13}
            strokeWidth={2}
          />
        ),
        ...(item.visibility === "private"
          ? { icon: <Icon icon={SquareLock02Icon} size={16} />, description: "Private" }
          : {}),
      })),
    [rooms],
  );

  // Typing @ in the composer suggests whoever is typing and the recent authors, with their pictures.
  const people = useMemo<MentionPerson[]>(
    () =>
      mentionCandidates(chat.messages, chat.typing).map((person) => ({
        id: person.name,
        name: person.name,
        avatar: person.avatar && WEB_API.avatarImage(person.avatar),
        tokenIcon: person.avatar ? (
          <img className={styles.tokenAvatar} src={WEB_API.avatarImage(person.avatar)} alt="" />
        ) : (
          <Icon icon={AtIcon} size={13} strokeWidth={2} />
        ),
        role: person.typing
          ? "Typing"
          : person.lastAt !== undefined
            ? `Last message ${formatTime(person.lastAt)}`
            : undefined,
      })),
    [chat.messages, chat.typing],
  );

  // Everyone who wrote here, by username, so a mention shows their picture and one of the reader
  // stands out.
  const mentioned = useMemo(() => {
    const seen = new Map<string, MentionedPerson>();
    for (const { author } of chat.messages) {
      seen.set(author.name, {
        avatar: author.avatar ? WEB_API.avatarImage(author.avatar) : undefined,
        me: author.mine,
      });
    }
    return seen;
  }, [chat.messages]);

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
        {room.moderates && (
          <ReportedPill
            count={chat.messages.filter((message) => message.reported).length}
            onOpen={() => {
              opener.current = menu.current;
              openDialog({ kind: "reports" });
            }}
          />
        )}
        <RoomMenu
          room={room}
          trigger={menu}
          onOpen={(shown) => {
            opener.current = menu.current;
            openDialog(shown);
          }}
        />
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
                    catalog={catalog}
                    rooms={rooms}
                    people={mentioned}
                    first={startsRun(chat.messages[index - 1], message)}
                    active={active === message.id}
                    picking={picking === message.id}
                    editing={editing === message.id}
                    focusable={focused === message.id}
                    moderates={room.moderates}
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
        {timedOut && <TimedOut until={timedOutUntil} />}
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
          disabled={!ready || timedOut}
          held={sending.cooldown !== null}
          people={people}
          channels={channels}
          markets={markets}
          tools={
            <>
              {hint?.markets[0] && (
                <MarketHint
                  key={`${hint.base}-${hint.start}`}
                  suggestion={hint}
                  market={hint.markets[0]}
                  onAccept={acceptMarketPing}
                  onDismiss={dismissMarketPing}
                />
              )}
              <Tooltip content="Mention a channel">
                <ChatComposerTool
                  aria-label="Mention a channel"
                  disabled={!ready || timedOut}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => composer.current?.openSuggestions("channel")}
                >
                  <span className={styles.triggerGlyph} aria-hidden>
                    #
                  </span>
                </ChatComposerTool>
              </Tooltip>
              <Tooltip content="Mention a market">
                <ChatComposerTool
                  aria-label="Mention a market"
                  disabled={!ready || timedOut}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => composer.current?.openSuggestions("market")}
                >
                  <span className={styles.triggerGlyph} aria-hidden>
                    $
                  </span>
                </ChatComposerTool>
              </Tooltip>
            </>
          }
          onSend={(draft) => {
            // Text the API would refuse stays in the box, with why, to be shortened.
            const body = cleanText(serializeDraft(draft.text, draft.mentions ?? [], rooms));
            const problem = messageError(body);
            if (problem) {
              setActionError(problem);
              return false;
            }
            const until = chat.nextPostAt();
            if (until !== null) {
              sending.hold({ message: API_RATE_LIMITS.post_message.message, until });
              return false;
            }
            void send(body);
          }}
          onTextChange={(text) => {
            draft.current = text;
            setDraftText(text);
            if (!text.trim()) {
              setDismissedPings((current) => (current.size === 0 ? current : new Set()));
            }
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
      {dialog && (
        <RoomDialogs
          key={dialog.key}
          room={room}
          dialog={dialog.shown}
          open={dialog.open}
          onClose={close}
          returnFocus={opener}
          onActed={(person, action) => {
            const undo = UNDO[action];
            const said = (did: RoomAction) => ACTED[did](person.name);
            done(
              said(action),
              undo &&
                (async () => {
                  await moderate(room.id, person.id, undo);
                  done(said(undo.action));
                }),
            );
          }}
          onMessageRemoved={(id) => {
            chat.drop(id);
            composer.current?.focus();
          }}
          isBlocked={(person) =>
            chat.messages.some(({ author }) => author.id === person && author.blocked)
          }
          recent={recentAuthors(chat.messages)}
          onBlock={(person, on) => void block(person, on)}
          onLeft={() => {
            onLeft(room);
            done(
              `You left ${room.name}`,
              room.visibility === "public" ? () => returnToRoom(room.id).then(onRoom) : undefined,
            );
          }}
          onDeleted={() => {
            onDeleted(room);
            done(`${room.name} was deleted`);
          }}
        />
      )}
    </div>
  );
}

/**
 * A token named in the draft, offered as a ping in the composer's toolbar: its logo and ticker
 * slide in beside the buttons, and choosing it turns the word into the market's ping in place.
 */
function MarketHint({
  suggestion,
  market,
  onAccept,
  onDismiss,
}: {
  suggestion: MarketSuggestion;
  market: Instrument;
  onAccept: (suggestion: MarketSuggestion, market: Instrument) => void;
  onDismiss: (suggestion: MarketSuggestion) => void;
}) {
  return (
    <span className={styles.marketHint}>
      <button
        type="button"
        className={styles.marketHintAccept}
        aria-label={`Ping ${marketName(market)}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onAccept(suggestion, market)}
      >
        <MarketLogo market={market.id} size={16} />
        <span className={styles.marketHintText}>
          <span className={styles.marketHintDollar} aria-hidden>
            $
          </span>
          {market.id}
        </span>
      </button>
      <button
        type="button"
        className={styles.marketHintDismiss}
        aria-label={`Don't ping ${suggestion.base}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onDismiss(suggestion)}
      >
        <Icon icon={Cancel01Icon} size={12} />
      </button>
    </span>
  );
}
