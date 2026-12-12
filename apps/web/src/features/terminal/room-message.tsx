"use client";

import {
  type ChatRoom,
  type InstrumentId,
  type MarketPing,
  type MessageId,
  REACTIONS,
  type Reaction,
  type RoomMessage,
} from "@dexera/api-client";
import {
  ArrowTurnBackwardIcon,
  AtIcon,
  Copy01Icon,
  Delete02Icon,
  Flag03Icon,
  HashtagIcon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  SmilePlusIcon,
  SquareLock02Icon,
  Tick02Icon,
  UserIcon,
  UserShield01Icon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import {
  FloatingButtonGroup,
  type FloatingButtonGroupItem,
} from "@/components/arc/floating-button-group/floating-button-group";
import { HoverCard } from "@/components/arc/hover-card/hover-card";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/arc/popover/popover";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { failureReason } from "@/components/cooldown/failure-reason";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import { avatarSrc } from "@/lib/account";
import { focusOnClose } from "@/lib/focus";
import {
  findMarket,
  formatChange,
  formatPrice,
  type MarketCatalog,
  marketTitle,
  priceDecimals,
} from "@/lib/market-format";
import { formatTime } from "@/lib/time";
import {
  encodeChannelNames,
  HIDDEN_CHANNEL,
  pingChipLabel,
  readableText,
  splitMessageTokens,
} from "./pings";
import {
  MESSAGE_SELECTOR,
  messageElementId,
  messageError,
  REACTION_EMOJI,
  REACTION_NAMES,
} from "./rooms";
import styles from "./rooms.module.css";

/** The toolbar button that opens the reaction picker, and the picker's own name. */
const ADD_REACTION = "Add reaction";

/** What a message can ask of the conversation around it. */
export type MessageActions = {
  /** The message the pointer or focus is on, which shows its toolbar; null for none. */
  activate: (id: MessageId | null) => void;
  /** Opens or closes the reaction picker of the message. */
  pick: (id: MessageId | null) => void;
  react: (message: RoomMessage, reaction: Reaction, on: boolean) => void;
  reply: (message: RoomMessage) => void;
  mention: (message: RoomMessage) => void;
  /** Opens the field on the person's own message, or closes it (null). */
  edit: (message: RoomMessage | null) => void;
  /** Saves the edited text; rejecting rolls the message back. */
  save: (message: RoomMessage, body: string) => Promise<void>;
  /** Deletes the person's message, once they have confirmed it. */
  remove: (message: RoomMessage) => void;
  /** Keeps the toolbar of the message while its menu is open; null lets it go. */
  hold: (id: MessageId | null) => void;
  /** Reports the message to Dexera. */
  report: (message: RoomMessage) => void;
  /** Blocks its author, or no longer. */
  block: (message: RoomMessage, on: boolean) => void;
  /** Deletes someone else's message, once confirmed. */
  moderate: (message: RoomMessage) => void;
  /** Opens its author's card: who they are, and what can be done about them. */
  person: (message: RoomMessage) => void;
  /** Deletes someone else's message, confirmed in place. */
  removeFor: (message: RoomMessage) => void;
  /** Scrolls to a message shown in the list. */
  jump: (id: MessageId) => void;
  /** Opens a pinged market in the terminal's chart. */
  selectMarket: (id: InstrumentId) => void;
  /** Opens a room a channel ping names. */
  openRoom: (room: ChatRoom) => void;
};

/** Someone a message can mention, by username: their picture, and whether it is the reader. */
export type MentionedPerson = { avatar?: string; me: boolean };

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
  catalog,
  rooms,
  people,
  first,
  active,
  picking,
  editing,
  focusable,
  moderates,
  actions,
}: {
  message: RoomMessage;
  catalog: MarketCatalog;
  /** The rooms the person can open, which name the channels a message pings. */
  rooms: readonly ChatRoom[];
  /** The people seen in the room by username, which draw a mention with their picture. */
  people: ReadonlyMap<string, MentionedPerson>;
  /** Whether the person moderates the room. */
  moderates: boolean;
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
  // What someone blocked wrote is folded away until asked for.
  const [revealed, setRevealed] = useState(false);
  const folded = author.blocked && !revealed;
  // The field edits channel pings by name; saving turns the names back into pings.
  const editable = readableText(message.body, rooms, { hidden: null });
  const text = (body: string) => (
    <MessageText
      text={body}
      pings={message.pings}
      catalog={catalog}
      rooms={rooms}
      people={people}
      onSelectMarket={actions.selectMarket}
      onOpenRoom={actions.openRoom}
    />
  );

  // The pointer moves the toolbar between messages, unless the keyboard holds one.
  const pointerLeads = (event: PointerEvent) =>
    event.pointerType !== "touch" && !keyboardInMessage();
  const onPointerEnter = (event: PointerEvent) => {
    if (pointerLeads(event)) actions.activate(id);
  };
  const onPointerLeave = (event: PointerEvent) => {
    if (pointerLeads(event)) actions.activate(null);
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
      id={messageElementId(id)}
      className={[styles.message, first && styles.first].filter(Boolean).join(" ")}
      data-active={active || undefined}
      data-reported={(message.reported && !folded) || undefined}
      tabIndex={focusable ? 0 : -1}
      onPointerEnter={onPointerEnter}
      onPointerMove={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onPointerUp={onPointerUp}
      onFocus={() => actions.activate(id)}
      onBlur={(event) => {
        // Focus leaving for the composer, say, keeps the toolbar while the pointer is still here.
        const { currentTarget, relatedTarget } = event;
        if (currentTarget.contains(relatedTarget) || currentTarget.matches(":hover")) {
          return;
        }
        actions.activate(null);
      }}
      onKeyDown={onKeyDown}
    >
      {message.reply && !folded && (
        <ReplyPreview reply={message.reply} rooms={rooms} onJump={actions.jump} />
      )}
      {folded ? (
        <p className={styles.folded}>
          <Icon icon={ViewOffSlashIcon} size={14} />
          <span>From someone you blocked</span>
          <button
            type="button"
            className={styles.foldedShow}
            onClick={(event) => {
              event.currentTarget.closest<HTMLElement>(MESSAGE_SELECTOR)?.focus();
              setRevealed(true);
            }}
          >
            Show
          </button>
        </p>
      ) : first ? (
        <>
          {author.mine ? (
            <Avatar name={author.name} className={styles.avatar} {...avatarSrc(author.avatar)} />
          ) : (
            // Out of the tab order, which the list keeps to one stop; the menu offers the same.
            <button
              type="button"
              tabIndex={-1}
              className={styles.authorButton}
              aria-label={`About ${author.name}`}
              onClick={() => actions.person(message)}
            >
              <Avatar name={author.name} {...avatarSrc(author.avatar)} />
            </button>
          )}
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
      {folded ? null : author.mine ? (
        // The person's own text turns into the field in place, so nothing around it moves.
        <InlineEdit
          className={styles.bodyEdit}
          value={editable}
          label="Message"
          variant="body"
          as="p"
          multiline
          clickToEdit={false}
          actions="hint"
          editing={editing}
          onEditingChange={(open) => actions.edit(open ? message : null)}
          validate={messageError}
          failureReason={(error) => failureReason(error, "Your edit wasn't saved.")}
          onSave={(body) => actions.save(message, encodeChannelNames(body, rooms))}
          render={(shown) => (
            <>
              {text(shown === editable ? message.body : encodeChannelNames(shown, rooms))}
              {edited}
            </>
          )}
        />
      ) : (
        <p className={styles.body}>
          {text(message.body)}
          {edited}
        </p>
      )}
      {message.reported && !folded && <Reported message={message} actions={actions} />}
      {message.reactions.length > 0 && !folded && (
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
                onClick={(event) => {
                  // Taking back the only one removes the chip: focus goes to its message.
                  if (item.mine && item.count === 1) {
                    event.currentTarget.closest<HTMLElement>(MESSAGE_SELECTOR)?.focus();
                  }
                  actions.react(message, item.reaction, !item.mine);
                }}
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
        <MessageToolbar
          message={message}
          rooms={rooms}
          picking={picking}
          folded={folded}
          moderates={moderates}
          actions={actions}
        />
      )}
    </li>
  );
}

/** Under a reported message, for those who moderate the room: its bin, and its author's card. */
function Reported({ message, actions }: { message: RoomMessage; actions: MessageActions }) {
  return (
    <div className={styles.reported}>
      <Icon icon={Flag03Icon} size={14} />
      <span>Reported</span>
      <button
        type="button"
        className={styles.reportedAction}
        aria-label={`Moderate ${message.author.name}`}
        title={`Moderate ${message.author.name}`}
        onClick={() => actions.person(message)}
      >
        <Icon icon={UserShield01Icon} />
      </button>
      <DeleteButton
        size="sm"
        variant="ghost"
        label="Delete reported message"
        confirmLabel="Delete for everyone"
        onConfirm={() => actions.removeFor(message)}
      />
    </div>
  );
}

/** Whether keyboard focus is in a message (on it, or in its toolbar). */
function keyboardInMessage() {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && focused.matches(":focus-visible")
    ? focused.closest(MESSAGE_SELECTOR) !== null
    : false;
}

/**
 * Plain text, with `@username` mentions, clickable `$INSTRUMENT` market pings and `#room` channel
 * pings set apart. Never rendered as HTML.
 */
function MessageText({
  text,
  pings,
  catalog,
  rooms,
  people,
  onSelectMarket,
  onOpenRoom,
}: {
  text: string;
  pings: readonly MarketPing[];
  catalog: MarketCatalog;
  rooms: readonly ChatRoom[];
  people: ReadonlyMap<string, MentionedPerson>;
  onSelectMarket: (id: InstrumentId) => void;
  onOpenRoom: (room: ChatRoom) => void;
}) {
  const segments = splitMessageTokens(text, pings, rooms);
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === "mention") {
          return (
            <PersonChip
              key={index}
              name={segment.text.slice(1)}
              person={people.get(segment.text.slice(1))}
            />
          );
        }
        if (segment.kind === "ping") {
          return (
            <MarketPingChip
              key={`${index}-${segment.ping.instrument}`}
              ping={segment.ping}
              catalog={catalog}
              onSelect={onSelectMarket}
            />
          );
        }
        if (segment.kind === "channel") {
          return (
            <ChannelChip key={`${index}-${segment.id}`} room={segment.room} onOpen={onOpenRoom} />
          );
        }
        return segment.text;
      })}
    </>
  );
}

/** Which way a change went, for its color and arrow. */
function direction(change: number | null | undefined): "up" | "down" | undefined {
  if (change == null || change === 0) return undefined;
  return change > 0 ? "up" : "down";
}

/**
 * A pinged market inside a message: its logo, ticker and price when it was sent, tinted by how its
 * day was going then. Hovering or focusing it opens a card with the market's name and figures;
 * clicking it opens the market's chart.
 */
function MarketPingChip({
  ping,
  catalog,
  onSelect,
}: {
  ping: MarketPing;
  catalog: MarketCatalog;
  onSelect: (id: InstrumentId) => void;
}) {
  const instrument = findMarket(catalog, ping.instrument);
  const title = marketTitle(ping.instrument, instrument);
  const symbol = pingChipLabel(ping.instrument, instrument);
  const formattedPrice =
    ping.price != null ? `$${formatPrice(ping.price, priceDecimals(instrument))}` : null;
  const formattedChange = ping.change_24h != null ? formatChange(ping.change_24h) : null;
  const trend = direction(ping.change_24h);
  const accessibleName = [`Open ${title} chart`, formattedPrice, formattedChange]
    .filter(Boolean)
    .join(", ");

  return (
    <HoverCard
      side="top"
      openDelay={300}
      content={
        <div className={styles.pingCard}>
          <div className={styles.pingCardHead}>
            <MarketLogo market={ping.instrument} size={28} />
            <div className={styles.pingCardName}>
              <span className={styles.pingCardTitle}>{instrument?.name ?? symbol}</span>
              <span className={styles.pingCardMeta}>{title}</span>
            </div>
          </div>
          {formattedPrice && (
            <div className={styles.pingCardFigures}>
              <span className={styles.pingCardPrice}>{formattedPrice}</span>
              {formattedChange && (
                <span className={styles.pingCardChange} data-direction={trend}>
                  {formattedChange}
                </span>
              )}
            </div>
          )}
        </div>
      }
    >
      <button
        type="button"
        className={styles.ping}
        data-kind="market"
        data-direction={trend}
        aria-label={accessibleName}
        onPointerUp={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(ping.instrument);
        }}
      >
        <span className={styles.pingLogo}>
          <MarketLogo market={ping.instrument} size={16} />
        </span>
        {symbol}
        {formattedPrice && <span className={styles.pingPrice}>{formattedPrice}</span>}
        {trend && <span className={styles.pingTrend} aria-hidden />}
      </button>
    </HoverCard>
  );
}

/**
 * A pinged room inside a message. A room the reader can open reads by name and opens on click,
 * with a lock when it is private. Any other reads `#no-access`, its name never sent to them.
 */
function ChannelChip({
  room,
  onOpen,
}: {
  room: ChatRoom | null;
  onOpen: (room: ChatRoom) => void;
}) {
  if (!room) {
    return (
      <Tooltip content="You can't open this room">
        <span className={styles.ping} data-kind="room" data-hidden="" tabIndex={0}>
          <Icon icon={SquareLock02Icon} size={13} strokeWidth={2} className={styles.pingIcon} />
          {HIDDEN_CHANNEL}
        </span>
      </Tooltip>
    );
  }
  const locked = room.visibility === "private";
  return (
    <button
      type="button"
      className={styles.ping}
      data-kind="room"
      aria-label={`Open ${room.name}${locked ? ", private room" : ""}`}
      onPointerUp={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(room);
      }}
    >
      <Icon
        icon={locked ? SquareLock02Icon : HashtagIcon}
        size={13}
        strokeWidth={2}
        className={styles.pingIcon}
      />
      {room.name}
    </button>
  );
}

/**
 * A mentioned person inside a message: their picture, or an at sign when the room has not seen
 * them, and their username. A mention of the reader stands out.
 */
function PersonChip({ name, person }: { name: string; person: MentionedPerson | undefined }) {
  return (
    <span className={styles.ping} data-kind="person" data-me={person?.me || undefined}>
      {person?.avatar ? (
        <img className={styles.pingAvatar} src={person.avatar} alt="" />
      ) : (
        <Icon icon={AtIcon} size={13} strokeWidth={2} className={styles.pingIcon} />
      )}
      {name}
    </span>
  );
}

/** The message a reply answers, above the reply: who wrote it and how it starts. */
function ReplyPreview({
  reply,
  rooms,
  onJump,
}: {
  reply: NonNullable<RoomMessage["reply"]>;
  rooms: readonly ChatRoom[];
  onJump: (id: MessageId) => void;
}) {
  // A reply outlives the message it answers, which then has no excerpt.
  const blocked = reply.author.blocked;
  const excerpt = blocked
    ? "Someone you blocked"
    : reply.excerpt != null
      ? readableText(reply.excerpt, rooms)
      : null;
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
        {!blocked && <span className={styles.replyAuthor}>@{reply.author.name}</span>}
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
  rooms,
  picking,
  folded,
  moderates,
  actions,
}: {
  message: RoomMessage;
  rooms: readonly ChatRoom[];
  picking: boolean;
  folded: boolean;
  moderates: boolean;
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
      ?.writeText(readableText(message.body, rooms))
      .then(() => setCopied(true))
      .catch(() => {});
  };

  const items: FloatingButtonGroupItem[] = [
    {
      id: "react",
      label: ADD_REACTION,
      icon: <Icon icon={SmilePlusIcon} />,
      expanded: picking,
      onSelect: () => actions.pick(picking ? null : message.id),
    },
    {
      id: "reply",
      label: "Reply",
      icon: <Icon icon={ArrowTurnBackwardIcon} />,
      onSelect: () => actions.reply(message),
    },
    mine
      ? {
          id: "edit",
          label: "Edit",
          icon: <Icon icon={PencilEdit02Icon} />,
          onSelect: () => actions.edit(message),
        }
      : {
          id: "mention",
          label: `Mention ${message.author.name}`,
          icon: <Icon icon={AtIcon} />,
          onSelect: () => actions.mention(message),
        },
    {
      id: "copy",
      label: copied ? "Copied" : "Copy text",
      icon: <Icon icon={copied ? Tick02Icon : Copy01Icon} />,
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
          {!folded && (
            <FloatingButtonGroup
              label={`Actions for ${message.author.name}'s message`}
              variant="floating"
              size="sm"
              items={items}
              iconOnly
            />
          )}
          {!mine && <MoreMenu message={message} moderates={moderates} actions={actions} />}
          {mine && (
            // Deleting asks in place: the bin opens a confirm and a cancel beside it.
            <DeleteButton
              size="md"
              variant="floating"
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
        aria-label={ADD_REACTION}
        // Back to the toolbar, which the message keeps while it has focus, unless an action in it
        // (Reply, Edit) has sent focus on.
        onCloseAutoFocus={(event) =>
          focusOnClose(event, tray.current?.querySelector<HTMLElement>("button"))
        }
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

/** What else can be done about someone else's message and its author. */
function MoreMenu({
  message,
  moderates,
  actions,
}: {
  message: RoomMessage;
  moderates: boolean;
  actions: MessageActions;
}) {
  const { author } = message;
  return (
    <DropdownMenu
      label={`More about ${author.name}'s message`}
      onOpenChange={(open) => actions.hold(open ? message.id : null)}
      onCloseAutoFocus={(event) => {
        // A dialog the pick opened keeps the focus it took.
        focusOnClose(event, document.getElementById(messageElementId(message.id)));
      }}
      trigger={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className={styles.moreButton}
          aria-label={`More about ${author.name}'s message`}
        >
          <Icon icon={MoreHorizontalIcon} />
        </Button>
      }
      // As in Discord: the person, then deleting, then reporting, each set apart.
      items={[
        {
          label: moderates ? `Moderate ${author.name}` : `About ${author.name}`,
          icon: <Icon icon={moderates ? UserShield01Icon : UserIcon} />,
          onSelect: () => actions.person(message),
        },
        {
          label: author.blocked ? `Unblock ${author.name}` : `Block ${author.name}`,
          icon: <Icon icon={ViewOffSlashIcon} />,
          onSelect: () => actions.block(message, !author.blocked),
        },
        ...(moderates
          ? [
              {
                label: "Delete message",
                icon: <Icon icon={Delete02Icon} />,
                destructive: true,
                separatorBefore: true,
                onSelect: () => actions.moderate(message),
              },
            ]
          : []),
        {
          label: "Report message",
          icon: <Icon icon={Flag03Icon} />,
          destructive: true,
          separatorBefore: true,
          onSelect: () => actions.report(message),
        },
      ]}
    />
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
  // What the person had reacted with as the picker opened: a pick closes it, so the row keeps the
  // state it was picked from while it fades out. Each opening mounts it afresh.
  const [mine] = useState(
    () => new Set(message.reactions.filter((item) => item.mine).map((item) => item.reaction)),
  );
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const at = buttons.findIndex((button) => button === document.activeElement);
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };
  return (
    <div className={styles.pickerRow} role="group" aria-label="Reactions" onKeyDown={onKeyDown}>
      {REACTIONS.map((reaction) => {
        const on = mine.has(reaction);
        return (
          <button
            key={reaction}
            type="button"
            className={styles.emoji}
            aria-label={REACTION_NAMES[reaction]}
            aria-pressed={on}
            onClick={() => onPick(reaction, !on)}
          >
            <span aria-hidden>{REACTION_EMOJI[reaction]}</span>
          </button>
        );
      })}
    </div>
  );
}
