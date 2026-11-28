"use client";

import type { NotificationKind } from "@dexera/api-client";
import {
  ArrowRight01Icon,
  BellIcon,
  BellOffIcon,
  Cancel01Icon,
  HeadphonesIcon,
  LiveStreaming01Icon,
  VolumeHighIcon,
  VolumeLowIcon,
  VolumeMute01Icon,
  VolumeOffIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/arc/popover/popover";
import { Switch } from "@/components/arc/switch/switch";
import { Icon } from "@/components/icon/icon";
import { snap } from "@/lib/scale";
import { formatTime, MINUTE_MS } from "@/lib/time";
import {
  type Controls,
  DEFAULT_FOCUS_PRESET,
  FOCUS_MINUTES,
  FOCUS_PRESET_IDS,
  FOCUS_PRESETS,
  type FocusPreset,
  NOTIFICATION_KINDS,
  VOLUME,
} from "@/lib/ui-preferences";
import { type Placement, useAlerts } from "./alerts-provider";
import { playChime } from "./chime";
import styles from "./control-center.module.css";
import { LevelMeter } from "./level-meter";
import { SessionDial } from "./session-dial";
import { Roll, Swap } from "./swap";
import { useNow } from "./use-now";

type DetailId = "focus" | "notifications";
type SetControls = (update: (current: Controls) => Controls) => void;

/** Tiles grow into their details and shrink back on this spring. */
const MORPH = motionTokens.spring.morph;
/** The tiles' corner in px, as motion keeps it round while a tile scales (`--radius-control`). */
const CORNER = 10;

const KIND_COPY: Record<NotificationKind, { label: string; only: string; detail: string }> = {
  alert: { label: "Alerts", only: "Alerts only", detail: "When an alert you set triggers" },
  mention: {
    label: "Chat mentions",
    only: "Mentions only",
    detail: "When someone mentions you in a room",
  },
  delisting: {
    label: "Delisted markets",
    only: "Delistings only",
    detail: "When an alert's market is delisted",
  },
};

const untilText = (time: number) => `Until ${formatTime(time)}`;
/** A Focus session of `minutes` from now. */
const sessionOf = (preset: FocusPreset, minutes: number) => ({
  preset,
  until: Date.now() + minutes * MINUTE_MS,
});

/**
 * Quick settings for notifications, on the model of Arc's control center. Focus runs a timed
 * session (a trading session, a backtest, research) that hides every notification, badges
 * included, until it ends; Notifications pauses toasts and the chime, and its chevron chooses
 * which kinds the person receives; Streaming blurs private details for screen sharing. Below,
 * the chime's volume, whose icon deafens. A chevron grows its tile into a detail over the
 * panel, which grows to hold it; Escape, Close or the scrim shrink it back.
 */
export function ControlCenter({
  placement,
  side,
  children,
}: {
  placement: Placement;
  side: "right" | "bottom";
  /** The account the panel opens beside; the account menu opens it. */
  children: ReactNode;
}) {
  const { controls, focused, setControls, openPanel, setOpenPanel } = useAlerts();
  const [detail, setDetail] = useState<DetailId | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const closeDetail = () => {
    const opened = detail;
    setDetail(null);
    // The tile comes back with the detail's close, so its chevron takes focus once it is there.
    requestAnimationFrame(() =>
      panel.current
        ?.querySelector<HTMLElement>(`[data-opens="${opened}"]`)
        ?.focus({ preventScroll: true }),
    );
  };

  return (
    <Popover
      open={openPanel?.panel === "controls" && openPanel.placement === placement}
      onOpenChange={(next) => {
        setOpenPanel(next ? { panel: "controls", placement } : null);
        if (!next) setDetail(null);
      }}
    >
      <PopoverAnchor asChild>
        <div ref={anchor} className={styles.anchor}>
          {children}
        </div>
      </PopoverAnchor>
      <PopoverContent
        ref={panel}
        side={side}
        align="end"
        sideOffset={10}
        className={styles.panel}
        aria-label="Control center"
        // Escape first closes an open detail, then the panel.
        onEscapeKeyDown={(event) => {
          if (!detail) return;
          event.preventDefault();
          closeDetail();
        }}
        // Opened from the account menu, so focus goes back to the account.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          anchor.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
        }}
      >
        <MotionConfig reducedMotion="user">
          <div className={styles.frame} data-detail={detail ?? undefined}>
            <Panel
              controls={controls}
              focused={focused}
              setControls={setControls}
              detail={detail}
              onOpen={setDetail}
              onClose={closeDetail}
            />
          </div>
        </MotionConfig>
      </PopoverContent>
    </Popover>
  );
}

function Panel({
  controls,
  focused,
  setControls,
  detail,
  onOpen,
  onClose,
}: {
  controls: Controls;
  focused: boolean;
  setControls: SetControls;
  detail: DetailId | null;
  onOpen: (detail: DetailId) => void;
  onClose: () => void;
}) {
  const session = focused ? controls.focus : null;
  const kinds = NOTIFICATION_KINDS.filter((kind) => controls.kinds[kind]);
  const [only] = kinds;
  const volumeIcon = controls.deafened
    ? "deafened"
    : controls.volume === 0
      ? "mute"
      : controls.volume < 50
        ? "low"
        : ("high" as const);
  const volumeGlyph = {
    deafened: VolumeOffIcon,
    mute: VolumeMute01Icon,
    low: VolumeLowIcon,
    high: VolumeHighIcon,
  }[volumeIcon];

  return (
    <>
      <div className={styles.grid} inert={detail !== null}>
        <div className={styles.slot} data-wide>
          {detail !== "focus" && (
            <Tile
              id="focus"
              icon={HeadphonesIcon}
              title={session ? FOCUS_PRESETS[session.preset].label : "Focus"}
              status={session ? untilText(session.until) : "Off"}
              active={session !== null}
              onToggle={() =>
                setControls((current) => ({
                  ...current,
                  focus: session
                    ? null
                    : sessionOf(DEFAULT_FOCUS_PRESET, FOCUS_PRESETS[DEFAULT_FOCUS_PRESET].minutes),
                }))
              }
              opens={{ label: "Focus session", onOpen: () => onOpen("focus") }}
            />
          )}
        </div>
        <div className={styles.slot}>
          {detail !== "notifications" && (
            <Tile
              id="notifications"
              icon={controls.notifications ? BellIcon : BellOffIcon}
              iconKey={controls.notifications ? "on" : "off"}
              title="Notifications"
              status={
                !controls.notifications
                  ? "Paused"
                  : kinds.length === NOTIFICATION_KINDS.length
                    ? "On"
                    : kinds.length === 1 && only
                      ? KIND_COPY[only].only
                      : kinds.length === 0
                        ? "None"
                        : `${kinds.length} of ${NOTIFICATION_KINDS.length} kinds`
              }
              active={controls.notifications && kinds.length > 0}
              onToggle={() =>
                setControls((current) => ({ ...current, notifications: !current.notifications }))
              }
              opens={{ label: "Notification settings", onOpen: () => onOpen("notifications") }}
            />
          )}
        </div>
        <div className={styles.slot}>
          <Tile
            id="streaming"
            icon={LiveStreaming01Icon}
            title="Streaming"
            status={controls.streaming ? "Private info hidden" : "Off"}
            active={controls.streaming}
            onToggle={() =>
              setControls((current) => ({ ...current, streaming: !current.streaming }))
            }
          />
        </div>
        <div className={styles.meters}>
          <LevelMeter
            label="Alert volume"
            control={
              <button
                type="button"
                className={styles.meterButton}
                aria-label="Deafen"
                aria-pressed={controls.deafened}
                onClick={() => {
                  // Undeafening plays the chime, so the person hears what they turned back on.
                  if (controls.deafened && controls.volume > 0) playChime(controls.volume);
                  setControls((current) => ({ ...current, deafened: !current.deafened }));
                }}
              >
                <Swap id={volumeIcon}>
                  <Icon icon={volumeGlyph} size={16} />
                </Swap>
              </button>
            }
            muted={controls.deafened}
            value={controls.volume}
            min={VOLUME.min}
            max={VOLUME.max}
            step={VOLUME.step}
            format={(value) => (controls.deafened ? "Deafened" : `${value}%`)}
            // Setting a volume undeafens, as it means the person wants to hear it.
            onChange={(volume) =>
              setControls((current) => ({ ...current, volume, deafened: false }))
            }
            onCommit={(volume) => {
              setControls((current) => ({ ...current, deafened: false }));
              playChime(volume);
            }}
          />
        </div>
      </div>
      <AnimatePresence>
        {detail && (
          <motion.div
            key="scrim"
            className={styles.scrim}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: motionTokens.duration.standard }}
            onClick={onClose}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {detail === "focus" && (
          <FocusDetail
            key="focus"
            controls={controls}
            focused={focused}
            setControls={setControls}
            onClose={onClose}
          />
        )}
        {detail === "notifications" && (
          <NotificationsDetail
            key="notifications"
            controls={controls}
            setControls={setControls}
            onClose={onClose}
          />
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * A quick setting: the tile toggles it, and a chevron, when there is one, opens its detail.
 * The tile, its icon, its title and the chevron share layout ids with the detail's surface,
 * icon, title and Close, so one grows into the other.
 */
function Tile({
  id,
  icon,
  iconKey = "icon",
  title,
  status,
  active,
  onToggle,
  opens,
}: {
  id: string;
  icon: IconSvgElement;
  iconKey?: string;
  title: string;
  status: string;
  active: boolean;
  onToggle: () => void;
  opens?: { label: string; onOpen: () => void };
}) {
  return (
    <motion.div
      layoutId={`tile-${id}`}
      className={styles.tile}
      data-active={active || undefined}
      style={{ borderRadius: CORNER }}
      transition={MORPH}
    >
      <button type="button" className={styles.tileMain} aria-pressed={active} onClick={onToggle}>
        <motion.span layoutId={`tile-${id}-icon`} className={styles.tileIcon} transition={MORPH}>
          <Swap id={iconKey}>
            <Icon icon={icon} size={20} />
          </Swap>
        </motion.span>
        <span className={styles.tileText}>
          <motion.span
            layoutId={`tile-${id}-title`}
            className={styles.tileTitle}
            transition={MORPH}
          >
            <Roll text={title} />
          </motion.span>
          <span className={styles.tileStatus}>
            <Roll text={status} />
          </span>
        </span>
      </button>
      {opens && (
        <motion.button
          layoutId={`tile-${id}-chevron`}
          type="button"
          className={styles.tileExpand}
          aria-label={opens.label}
          aria-haspopup="dialog"
          data-opens={id}
          transition={MORPH}
          onClick={opens.onOpen}
        >
          <Icon icon={ArrowRight01Icon} size={16} />
        </motion.button>
      )}
    </motion.div>
  );
}

/** A tile grown over the panel: its icon, title and Close, then the setting's controls. */
function Detail({
  id,
  title,
  icon,
  iconKey = "icon",
  active,
  onClose,
  children,
}: {
  id: DetailId;
  title: string;
  icon: IconSvgElement;
  iconKey?: string;
  active: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
  }, []);

  // Tab cycles inside the detail; the panel behind it is inert.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const focusable = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]'),
    ];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <motion.div
      layoutId={`tile-${id}`}
      className={styles.detail}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      style={{ borderRadius: CORNER }}
      transition={MORPH}
      onKeyDown={onKeyDown}
    >
      <div className={styles.detailHead}>
        <motion.span
          layoutId={`tile-${id}-icon`}
          className={styles.tileIcon}
          data-active={active || undefined}
          transition={MORPH}
        >
          <Swap id={iconKey}>
            <Icon icon={icon} size={20} />
          </Swap>
        </motion.span>
        <motion.h2
          layoutId={`tile-${id}-title`}
          id={titleId}
          className={styles.detailTitle}
          transition={MORPH}
        >
          {title}
        </motion.h2>
        <motion.button
          ref={close}
          layoutId={`tile-${id}-chevron`}
          type="button"
          className={styles.close}
          aria-label="Close"
          transition={MORPH}
          onClick={onClose}
        >
          <Icon icon={Cancel01Icon} size={16} />
        </motion.button>
      </div>
      <motion.div
        className={styles.detailBody}
        initial={{ opacity: 0 }}
        animate={{
          opacity: 1,
          transition: { delay: 0.08, duration: motionTokens.duration.standard },
        }}
        exit={{ opacity: 0, transition: { duration: motionTokens.duration.instant } }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

function FocusDetail({
  controls,
  focused,
  setControls,
  onClose,
}: {
  controls: Controls;
  focused: boolean;
  setControls: SetControls;
  onClose: () => void;
}) {
  const session = focused ? controls.focus : null;
  // The time the dial counts from; its "Until" times move on while the detail is open.
  const now = useNow();
  // Edits stay here until Start or Update.
  const [preset, setPreset] = useState<FocusPreset>(session?.preset ?? DEFAULT_FOCUS_PRESET);
  const [minutes, setMinutes] = useState(() =>
    session
      ? snap((session.until - Date.now()) / MINUTE_MS, FOCUS_MINUTES)
      : FOCUS_PRESETS[preset].minutes,
  );
  const start = () => {
    setControls((current) => ({
      ...current,
      focus: sessionOf(preset, minutes),
    }));
    onClose();
  };

  return (
    <Detail
      id="focus"
      title="Focus"
      icon={HeadphonesIcon}
      active={session !== null}
      onClose={onClose}
    >
      <Presets
        value={preset}
        onChange={(next) => {
          setPreset(next);
          setMinutes(FOCUS_PRESETS[next].minutes);
        }}
      />
      <SessionDial
        minutes={minutes}
        onChange={setMinutes}
        until={(length) => untilText(now + length * MINUTE_MS)}
      />
      <div className={styles.actions}>
        {session && (
          <Button
            variant="secondary"
            onClick={() => {
              setControls((current) => ({ ...current, focus: null }));
              onClose();
            }}
          >
            End session
          </Button>
        )}
        <Button onClick={start}>{session ? "Update session" : "Start session"}</Button>
      </div>
    </Detail>
  );
}

/** Focus presets as a radio group; the highlight slides to the chosen one. */
function Presets({
  value,
  onChange,
}: {
  value: FocusPreset;
  onChange: (preset: FocusPreset) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const offset = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (offset === undefined) return;
    event.preventDefault();
    const count = FOCUS_PRESET_IDS.length;
    const next = FOCUS_PRESET_IDS[(FOCUS_PRESET_IDS.indexOf(value) + offset + count) % count];
    if (!next) return;
    onChange(next);
    group.current?.querySelector<HTMLElement>(`[data-preset="${next}"]`)?.focus();
  };
  return (
    <div
      ref={group}
      className={styles.modes}
      role="radiogroup"
      aria-label="What for"
      onKeyDown={onKeyDown}
    >
      {FOCUS_PRESET_IDS.map((preset) => (
        <button
          key={preset}
          type="button"
          role="radio"
          aria-checked={preset === value}
          tabIndex={preset === value ? 0 : -1}
          className={styles.mode}
          data-preset={preset}
          onClick={() => onChange(preset)}
        >
          {preset === value && (
            <motion.span
              layoutId="focus-preset"
              className={styles.modeHighlight}
              transition={motionTokens.spring.morph}
            />
          )}
          <span className={styles.modeLabel}>{FOCUS_PRESETS[preset].label}</span>
        </button>
      ))}
    </div>
  );
}

function NotificationsDetail({
  controls,
  setControls,
  onClose,
}: {
  controls: Controls;
  setControls: SetControls;
  onClose: () => void;
}) {
  return (
    <Detail
      id="notifications"
      title="Notifications"
      icon={controls.notifications ? BellIcon : BellOffIcon}
      iconKey={controls.notifications ? "on" : "off"}
      active={controls.notifications}
      onClose={onClose}
    >
      <Row
        label="All notifications"
        {...(controls.notifications ? {} : { description: "Paused until you resume" })}
        checked={controls.notifications}
        onChange={(notifications) => setControls((current) => ({ ...current, notifications }))}
      />
      <div className={styles.kinds} role="group" aria-label="Receive">
        {NOTIFICATION_KINDS.map((kind) => (
          <Row
            key={kind}
            label={KIND_COPY[kind].label}
            description={KIND_COPY[kind].detail}
            checked={controls.kinds[kind]}
            onChange={(on) =>
              setControls((current) => ({ ...current, kinds: { ...current.kinds, [kind]: on } }))
            }
          />
        ))}
      </div>
    </Detail>
  );
}

function Row({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className={styles.row}>
      <span className={styles.rowText}>
        <span className={styles.rowLabel} id={`${id}-label`}>
          {label}
        </span>
        {description && (
          <span className={styles.rowDescription}>
            <Roll text={description} />
          </span>
        )}
      </span>
      <Switch aria-labelledby={`${id}-label`} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
