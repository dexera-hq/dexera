"use client";

import * as PopoverPrimitive from "@radix-ui/react-popover";
import {
  AnimatePresence,
  type AnimationPlaybackControls,
  animate,
  type HTMLMotionProps,
  motion,
  type TargetAndTransition,
  type Transition,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
  type Variants,
} from "motion/react";
import {
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Loading, SampleCircle, SampleRows } from "@/components/loading/loading";
import { Alert } from "../alert/alert";
import { Avatar } from "../avatar/avatar";
// Dexera: Hugeicons replace lucide-react (see UI-SOURCES.md).
import {
  Bell,
  Check,
  CheckCheck,
  CircleCheck,
  CircleDot,
  MessageCircle,
  Trash2,
  TriangleAlert,
  X,
} from "../lib/icons";
import { motionTokens } from "../lib/motion-tokens";
import { ScrollArea } from "../scroll-area/scroll-area";
import styles from "./notification-center.module.css";

export interface NotificationItem {
  id: string;
  title: string;
  description?: string;
  time: string;
  read?: boolean;
  tone?: "info" | "success" | "warning";
  /** A local portrait asset for person-generated updates. */
  actor?: { name: string; photo: string };
  /** Dexera: the item's own visual, such as a market's logo, in place of the tone's icon. */
  icon?: ReactNode;
  /** Dexera: what the collapsed row and the opened details say, when the item has no description. */
  preview?: string;
  /** Dexera: the description is private; it blurs while the page streams (`data-sensitive`). */
  sensitive?: boolean;
}

export interface NotificationCenterProps {
  notifications: NotificationItem[];
  label?: string;
  onReadChange?: (notification: NotificationItem, read: boolean) => void;
  onDismiss?: (notification: NotificationItem) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  avoidCollisions?: boolean;
  /** Dexera: one call for Mark all read, instead of `onReadChange` for each unread item. */
  onMarkAllRead?: () => void;
  /** Dexera: one call for Clear read, instead of `onDismiss` for each read item. */
  onClearRead?: () => void;
  /** Dexera: where the panel opens beside the trigger. */
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  /** Dexera: the first page is on its way, so an empty list means nothing yet. */
  loading?: boolean;
  /** Dexera: why the list could not load; shown in its place, never as an empty list. */
  error?: string | null;
  /** Dexera: what the empty list says. */
  emptyDescription?: string;
  /**
   * Dexera: opens beside this element instead of a bell of its own, such as an account button
   * whose menu opens the panel; focus returns to its first button when the panel closes.
   */
  anchor?: ReactNode;
}

type View = "all" | "unread";

const enter: Transition = {
  duration: motionTokens.duration.standard,
  ease: [...motionTokens.ease.enter],
};
const exitFast: Transition = {
  duration: motionTokens.duration.fast,
  ease: [...motionTokens.ease.standard],
};
const instant: Transition = { duration: 0 };
const textIn: TargetAndTransition = {
  opacity: 0,
  y: "0.3em",
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  y: "-0.3em",
  filter: `blur(${motionTokens.blur.subtle}px)`,
  transition: exitFast,
};
const iconIn: TargetAndTransition = {
  opacity: 0,
  scale: 0.6,
  filter: `blur(${motionTokens.blur.subtle}px)`,
};
const shown: TargetAndTransition = { opacity: 1, y: "0em", scale: 1, filter: "blur(0px)" };
const fadeOut: TargetAndTransition = {
  opacity: 0,
  transition: { duration: motionTokens.duration.instant },
};
/** Bulk actions cascade down the list, capped so the whole sweep stays under a quarter second. */
const cascade = (index: number) => Math.min(index * motionTokens.stagger.item, 0.2);

/** Outgoing copies are hidden from assistive tech while they fade, so live text reads only the current value. */
function Swap(props: HTMLMotionProps<"span">) {
  const present = useIsPresent();
  return <motion.span {...props} aria-hidden={present ? props["aria-hidden"] : true} />;
}

function SwapText({ children, reduce }: { children: string; reduce: boolean | null }) {
  return (
    <span className={styles.swap}>
      <AnimatePresence mode="popLayout" initial={false}>
        <Swap
          key={children}
          className={styles.swapLine}
          initial={reduce ? { opacity: 0 } : textIn}
          animate={shown}
          exit={reduce ? fadeOut : textOut}
          transition={reduce ? instant : enter}
        >
          {children}
        </Swap>
      </AnimatePresence>
    </span>
  );
}

const rollVariants: Variants = {
  enter: (direction: number) => ({
    opacity: 0,
    y: direction >= 0 ? "0.7em" : "-0.7em",
    filter: `blur(${motionTokens.blur.subtle}px)`,
  }),
  center: { opacity: 1, y: "0em", filter: "blur(0px)" },
  exit: (direction: number) => ({
    opacity: 0,
    y: direction >= 0 ? "-0.7em" : "0.7em",
    filter: `blur(${motionTokens.blur.subtle}px)`,
    transition: exitFast,
  }),
};

/** Counts roll like an odometer: a higher number rises from below, a lower one drops from above. */
function RollingCount({
  value,
  display = String(value),
  reduce,
}: {
  value: number;
  display?: string;
  reduce: boolean | null;
}) {
  const [previous, setPrevious] = useState(value);
  const [direction, setDirection] = useState(0);
  if (value !== previous) {
    setDirection(value > previous ? 1 : -1);
    setPrevious(value);
  }
  return (
    <span className={styles.roll}>
      <AnimatePresence mode="popLayout" initial={false} custom={direction}>
        <Swap
          key={display}
          className={styles.rollValue}
          custom={direction}
          variants={reduce ? undefined : rollVariants}
          initial={reduce ? { opacity: 0 } : "enter"}
          animate={reduce ? { opacity: 1 } : "center"}
          exit={reduce ? fadeOut : "exit"}
          transition={
            reduce
              ? instant
              : { y: motionTokens.spring.snappy, opacity: exitFast, filter: exitFast }
          }
        >
          {display}
        </Swap>
      </AnimatePresence>
    </span>
  );
}

/** Follows the width of its content. After `morphKey` changes the width springs from the old size to the new one, then returns to auto, so a longer label grows the control instead of snapping it. */
function MorphWidth({
  reduce,
  morphKey,
  children,
}: {
  reduce: boolean | null;
  morphKey: string;
  children: ReactNode;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const width = useMotionValue<number | "auto">("auto");
  const changedAt = useRef(0);
  useLayoutEffect(() => {
    changedAt.current = performance.now();
  }, [morphKey]);
  useEffect(() => {
    const node = content.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let last: number | undefined;
    let controls: AnimationPlaybackControls | undefined;
    const settle = () => {
      width.jump("auto");
      if (frame.current) frame.current.style.width = "auto";
    };
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.borderBoxSize?.[0]?.inlineSize ?? node.offsetWidth;
      const current = width.get();
      const from = typeof current === "number" ? current : last;
      last = next;
      controls?.stop();
      if (
        reduce ||
        from === undefined ||
        from === next ||
        performance.now() - changedAt.current > 120
      )
        return settle();
      // Pin the old width before this frame paints, then spring to the new one.
      if (frame.current) frame.current.style.width = `${from}px`;
      controls = animate(width, [from, next], { ...motionTokens.spring.morph, onComplete: settle });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      controls?.stop();
    };
  }, [width, reduce]);
  return (
    <motion.span ref={frame} className={styles.morph} style={{ width }}>
      <span ref={content} className={styles.morphContent}>
        {children}
      </span>
    </motion.span>
  );
}

function NotificationVisual({ item }: { item: NotificationItem }) {
  if (item.icon)
    return (
      <span className={styles.eventIcon} aria-hidden="true">
        {item.icon}
      </span>
    );
  if (item.actor) return <Avatar name={item.actor.name} src={item.actor.photo} size="md" />;
  return (
    <span className={[styles.eventIcon, styles[item.tone ?? "info"]].join(" ")} aria-hidden="true">
      {item.tone === "warning" ? (
        <TriangleAlert size={18} strokeWidth={1.7} />
      ) : item.tone === "success" ? (
        <CircleCheck size={18} strokeWidth={1.7} />
      ) : (
        <MessageCircle size={18} strokeWidth={1.7} />
      )}
    </span>
  );
}

export function NotificationCenter({
  loading = false,
  error = null,
  notifications: items,
  label = "Notifications",
  onReadChange,
  onDismiss,
  open,
  onOpenChange,
  avoidCollisions = true,
  onMarkAllRead,
  onClearRead,
  side = "bottom",
  align = "center",
  emptyDescription = "New updates will appear here.",
  anchor,
}: NotificationCenterProps) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const layoutId = useId();
  const [internalOpen, setInternalOpen] = useState(false);
  // Dexera: the caller owns the list and updates it from the callbacks, so it can change while open.
  const [view, setView] = useState<View>("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());
  const allTabRef = useRef<HTMLButtonElement>(null);
  const unreadTabRef = useRef<HTMLButtonElement>(null);
  const isOpen = open ?? internalOpen;
  const unreadCount = useMemo(() => items.filter((item) => !item.read).length, [items]);
  const readCount = items.length - unreadCount;
  const visible = view === "unread" ? items.filter((item) => !item.read) : items;
  // Dexera: nothing is known of the list until it loads, so nothing is said of it.
  const known = !loading && !error;
  const summary = !known
    ? loading
      ? "Checking for updates"
      : "Updates unavailable"
    : unreadCount
      ? `${unreadCount} update${unreadCount === 1 ? "" : "s"} waiting for you`
      : "You’re all caught up";
  // Dexera: Clear all read only in the All view, where the read ones show.
  const bulkActions = [
    ...(view === "all" && readCount > 0
      ? [{ key: "clear", label: "Clear all read", Icon: Trash2, run: clearRead }]
      : []),
    ...(unreadCount > 0
      ? [{ key: "mark", label: "Mark all read", Icon: CheckCheck, run: markAllRead }]
      : []),
  ];

  function setOpen(next: boolean) {
    if (open === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  }

  function toggleRead(item: NotificationItem) {
    const next = !item.read;
    if (next && view === "unread") {
      const index = visible.findIndex((entry) => entry.id === item.id);
      const nextId = visible[index + 1]?.id ?? visible[index - 1]?.id;
      requestAnimationFrame(() =>
        nextId ? itemRefs.current.get(nextId)?.focus() : unreadTabRef.current?.focus(),
      );
    }
    setBulk(false);
    if (next && view === "unread") setExpandedId(null);
    onReadChange?.(item, next);
  }

  function markAllRead() {
    if (onMarkAllRead) onMarkAllRead();
    else items.filter((item) => !item.read).forEach((item) => onReadChange?.(item, true));
    setBulk(true);
    setExpandedId(null);
    requestAnimationFrame(() => (view === "unread" ? unreadTabRef : allTabRef).current?.focus());
  }

  function dismiss(item: NotificationItem) {
    const index = visible.findIndex((entry) => entry.id === item.id);
    const nextId = visible[index + 1]?.id ?? visible[index - 1]?.id;
    requestAnimationFrame(() =>
      nextId ? itemRefs.current.get(nextId)?.focus() : unreadTabRef.current?.focus(),
    );
    setBulk(false);
    if (expandedId === item.id) setExpandedId(null);
    onDismiss?.(item);
  }

  function clearRead() {
    if (onClearRead) onClearRead();
    else items.filter((item) => item.read).forEach((item) => onDismiss?.(item));
    setBulk(true);
    requestAnimationFrame(() => allTabRef.current?.focus());
  }

  const height: Transition = reduce
    ? instant
    : { height: motionTokens.spring.smooth, opacity: enter };

  return (
    <PopoverPrimitive.Root open={isOpen} onOpenChange={setOpen}>
      {anchor !== undefined ? (
        <PopoverPrimitive.Anchor asChild>
          <div ref={anchorRef} className={styles.anchor}>
            {anchor}
          </div>
        </PopoverPrimitive.Anchor>
      ) : (
        <PopoverPrimitive.Trigger asChild>
          {/* The trigger anchors the panel, so it gives press feedback with color only; scaling it would shift the panel. */}
          <button
            className={styles.trigger}
            type="button"
            aria-label={`${label}${unreadCount ? `, ${unreadCount} unread` : ""}`}
          >
            <motion.span
              animate={{ rotate: isOpen && !reduce ? -12 : 0 }}
              transition={reduce ? instant : motionTokens.spring.snappy}
            >
              <Bell size={19} strokeWidth={1.75} aria-hidden="true" />
            </motion.span>
            <AnimatePresence initial={false}>
              {unreadCount > 0 && (
                <motion.span
                  key="badge"
                  className={styles.badge}
                  aria-hidden="true"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduce ? fadeOut : { opacity: 0, scale: 0.6, transition: exitFast }}
                  transition={reduce ? instant : motionTokens.spring.snappy}
                >
                  <RollingCount
                    value={unreadCount}
                    display={unreadCount > 9 ? "9+" : String(unreadCount)}
                    reduce={reduce}
                  />
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        </PopoverPrimitive.Trigger>
      )}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          className={styles.panel}
          align={align}
          side={side}
          sideOffset={12}
          collisionPadding={12}
          avoidCollisions={avoidCollisions}
          aria-label={label}
          onCloseAutoFocus={
            anchor === undefined
              ? undefined
              : (event) => {
                  event.preventDefault();
                  anchorRef.current
                    ?.querySelector<HTMLElement>("button")
                    ?.focus({ preventScroll: true });
                }
          }
        >
          <div className={styles.header}>
            <div>
              <div className={styles.heading}>
                <h2>{label}</h2>
                {known && (
                  <span className={styles.count}>
                    <RollingCount value={unreadCount} reduce={reduce} />
                  </span>
                )}
              </div>
              <p aria-live="polite">
                <SwapText reduce={reduce}>{summary}</SwapText>
              </p>
            </div>
            <PopoverPrimitive.Close className={styles.close} aria-label="Close notifications">
              <X size={17} strokeWidth={1.75} aria-hidden="true" />
            </PopoverPrimitive.Close>
          </div>

          <div className={styles.toolbar}>
            <div className={styles.viewSwitch} role="group" aria-label="Show notifications">
              {(["all", "unread"] as const).map((next) => (
                <button
                  key={next}
                  ref={next === "unread" ? unreadTabRef : allTabRef}
                  type="button"
                  className={view === next ? styles.viewActive : undefined}
                  aria-pressed={view === next}
                  onClick={() => {
                    setBulk(false);
                    setView(next);
                    setExpandedId(null);
                  }}
                >
                  {view === next && (
                    <motion.span
                      className={styles.viewHighlight}
                      layoutId={`${layoutId}-view`}
                      transition={reduce ? instant : motionTokens.spring.morph}
                    />
                  )}
                  <span>{next === "all" ? "All" : "Unread"}</span>
                </button>
              ))}
            </div>
            {/* Dexera: Arc's footer (the read count and Clear read) is gone; its action joins Mark
                all read here. */}
            <div className={styles.bulkActions}>
              <AnimatePresence initial={false} mode="popLayout">
                {bulkActions.map(({ key, label, Icon, run }) => (
                  <motion.button
                    key={key}
                    layout={reduce ? false : "position"}
                    type="button"
                    className={styles.markAll}
                    aria-label={label}
                    onClick={run}
                    initial={
                      reduce
                        ? { opacity: 0 }
                        : { opacity: 0, filter: `blur(${motionTokens.blur.subtle}px)` }
                    }
                    animate={{ opacity: 1, filter: "blur(0px)" }}
                    exit={
                      reduce
                        ? fadeOut
                        : {
                            opacity: 0,
                            filter: `blur(${motionTokens.blur.subtle}px)`,
                            transition: exitFast,
                          }
                    }
                    transition={reduce ? instant : { ...enter, layout: motionTokens.spring.morph }}
                  >
                    <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span aria-hidden="true">{label}</span>
                  </motion.button>
                ))}
              </AnimatePresence>
            </div>
          </div>

          {/* Rows collapse their own height on the way out, so the list and the panel close the gap together. */}
          {/* Dexera: the list scrolls in Arc's scroll area with the app's thin overlay bar. */}
          <ScrollArea viewportClassName={styles.listViewport} fade={0} focusable={false}>
            <Loading
              loading={loading}
              label="Loading notifications"
              sample={
                <div className={styles.list}>
                  <SampleRows
                    row={`${styles.item} ${styles.itemMain}`}
                    icon={<SampleCircle size={28} />}
                  >
                    <div className={styles.itemToggle}>
                      <span className={styles.itemTitle}>
                        <strong>Filler for a title</strong>
                      </span>
                      <span className={styles.itemPreview}>Filler for what it says</span>
                    </div>
                  </SampleRows>
                </div>
              }
            >
              {() =>
                error ? (
                  <div className={styles.list}>
                    <Alert tone="danger" title={error} />
                  </div>
                ) : (
                  <div
                    className={styles.list}
                    role="list"
                    aria-label={view === "all" ? "All notifications" : "Unread notifications"}
                  >
                    <AnimatePresence initial={false} custom={bulk}>
                      {visible.map((item, index) => (
                        <motion.div
                          key={item.id}
                          role="listitem"
                          className={styles.row}
                          custom={bulk}
                          variants={{
                            exit: (isBulk: boolean) =>
                              reduce
                                ? fadeOut
                                : {
                                    height: 0,
                                    opacity: 0,
                                    transition: {
                                      height: {
                                        ...motionTokens.spring.smooth,
                                        delay: isBulk ? cascade(index) : 0,
                                      },
                                      opacity: { ...exitFast, delay: isBulk ? cascade(index) : 0 },
                                    },
                                  },
                          }}
                          initial={reduce ? { opacity: 0 } : { height: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit="exit"
                          transition={height}
                        >
                          <article
                            className={[
                              styles.item,
                              item.read ? styles.itemRead : "",
                              expandedId === item.id ? styles.itemExpanded : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            style={{ "--index": Math.min(index, 7) }}
                          >
                            <div className={styles.itemMain}>
                              <NotificationVisual item={item} />
                              <button
                                ref={(node) => {
                                  if (node) itemRefs.current.set(item.id, node);
                                  else itemRefs.current.delete(item.id);
                                }}
                                type="button"
                                className={styles.itemToggle}
                                aria-expanded={expandedId === item.id}
                                aria-label={`${item.title}${item.read ? "" : ", unread"}. ${expandedId === item.id ? "Hide details" : "Show details"}`}
                                onClick={() =>
                                  setExpandedId((current) => (current === item.id ? null : item.id))
                                }
                              >
                                <span className={styles.itemTitle}>
                                  <strong>{item.title}</strong>
                                  <AnimatePresence initial={false} custom={bulk}>
                                    {!item.read && (
                                      <motion.span
                                        key="dot"
                                        className={styles.unreadDot}
                                        aria-hidden="true"
                                        custom={bulk}
                                        variants={{
                                          exit: (isBulk: boolean) =>
                                            reduce
                                              ? fadeOut
                                              : {
                                                  opacity: 0,
                                                  scale: 0.3,
                                                  transition: {
                                                    ...exitFast,
                                                    delay: isBulk ? cascade(index) : 0,
                                                  },
                                                },
                                        }}
                                        initial={
                                          reduce ? { opacity: 0 } : { opacity: 0, scale: 0.3 }
                                        }
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit="exit"
                                        transition={reduce ? instant : motionTokens.spring.snappy}
                                      />
                                    )}
                                  </AnimatePresence>
                                </span>
                                <span
                                  className={styles.itemPreview}
                                  data-sensitive={item.sensitive || undefined}
                                >
                                  {item.description ??
                                    item.preview ??
                                    (item.actor
                                      ? `From ${item.actor.name}`
                                      : "View update details")}
                                </span>
                              </button>
                              <time className={styles.time}>{item.time}</time>
                            </div>
                            <AnimatePresence initial={false}>
                              {expandedId === item.id && (
                                <motion.div
                                  className={styles.details}
                                  initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                  animate={{ height: "auto", opacity: 1 }}
                                  exit={
                                    reduce
                                      ? fadeOut
                                      : {
                                          height: 0,
                                          opacity: 0,
                                          transition: {
                                            height: motionTokens.spring.smooth,
                                            opacity: exitFast,
                                          },
                                        }
                                  }
                                  transition={height}
                                >
                                  <p data-sensitive={item.sensitive || undefined}>
                                    {item.description ??
                                      item.preview ??
                                      (item.actor
                                        ? `${item.actor.name} shared an update with you.`
                                        : "This update is ready to review.")}
                                  </p>
                                  <div className={styles.itemActions}>
                                    <button type="button" onClick={() => toggleRead(item)}>
                                      <MorphWidth
                                        reduce={reduce}
                                        morphKey={item.read ? "read" : "unread"}
                                      >
                                        <span className={styles.actionIcon}>
                                          <AnimatePresence mode="popLayout" initial={false}>
                                            <Swap
                                              key={item.read ? "unread" : "read"}
                                              className={styles.actionGlyph}
                                              initial={reduce ? { opacity: 0 } : iconIn}
                                              animate={shown}
                                              exit={
                                                reduce
                                                  ? fadeOut
                                                  : { ...iconIn, transition: exitFast }
                                              }
                                              transition={
                                                reduce ? instant : motionTokens.spring.snappy
                                              }
                                            >
                                              {item.read ? (
                                                <CircleDot
                                                  size={14}
                                                  strokeWidth={1.75}
                                                  aria-hidden="true"
                                                />
                                              ) : (
                                                <Check
                                                  size={14}
                                                  strokeWidth={1.75}
                                                  aria-hidden="true"
                                                />
                                              )}
                                            </Swap>
                                          </AnimatePresence>
                                        </span>
                                        <SwapText reduce={reduce}>
                                          {item.read ? "Mark unread" : "Mark read"}
                                        </SwapText>
                                      </MorphWidth>
                                    </button>
                                    <button type="button" onClick={() => dismiss(item)}>
                                      <X size={14} strokeWidth={1.75} aria-hidden="true" />
                                      Dismiss
                                    </button>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </article>
                        </motion.div>
                      ))}
                      {/* The empty state opens its height on the same spring the rows close on, so the panel morphs between them instead of stacking both. After a bulk action it waits for the cascade to get going, so the panel never grows before it shrinks. */}
                      {visible.length === 0 && (
                        <motion.div
                          key="empty"
                          className={styles.emptyFrame}
                          initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={
                            reduce
                              ? fadeOut
                              : {
                                  height: 0,
                                  opacity: 0,
                                  transition: {
                                    height: motionTokens.spring.smooth,
                                    opacity: exitFast,
                                  },
                                }
                          }
                          transition={
                            reduce
                              ? instant
                              : {
                                  height: {
                                    ...motionTokens.spring.smooth,
                                    delay: bulk ? cascade(3) : 0,
                                  },
                                  opacity: { ...enter, delay: motionTokens.duration.fast },
                                }
                          }
                        >
                          <motion.div
                            className={styles.empty}
                            initial={reduce ? false : { y: 6 }}
                            animate={{ y: 0 }}
                            transition={
                              reduce ? instant : { ...enter, delay: motionTokens.duration.fast }
                            }
                          >
                            <CircleCheck size={24} strokeWidth={1.5} aria-hidden="true" />
                            <strong>
                              <SwapText reduce={reduce}>
                                {view === "unread" ? "Nothing unread" : "All clear"}
                              </SwapText>
                            </strong>
                            <p>
                              <SwapText reduce={reduce}>
                                {view === "unread" ? "You’ve seen every update." : emptyDescription}
                              </SwapText>
                            </p>
                            {/* Dexera: no "View all updates" button; the All tab above does the same. */}
                          </motion.div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )
              }
            </Loading>
          </ScrollArea>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export default NotificationCenter;
