"use client";

import type { NotificationKind } from "@dexera/api-client";
import { useState } from "react";
import { Switch } from "@/components/arc/switch/switch";
import { NOTIFICATION_KINDS, VOLUME } from "@/lib/ui-preferences";
import { useAlerts } from "./alerts-provider";
import styles from "./notification-settings.module.css";

const KIND_COPY = {
  alert: {
    label: "Market alerts",
    description: "Show notifications when an alert you set triggers.",
  },
  mention: {
    label: "Chat mentions",
    description: "Show notifications when someone mentions you in a room.",
  },
} satisfies Record<NotificationKind, { label: string; description: string }>;

export function NotificationSettings() {
  const { controls, focused, setControls } = useAlerts();
  const [notice, setNotice] = useState("");
  function saved() {
    setNotice("Notification preferences saved in this browser.");
  }
  return (
    <section className={styles.section} aria-labelledby="notification-settings-title">
      <header>
        <h2 id="notification-settings-title">Notification preferences</h2>
        <p>Changes apply immediately and stay in this browser, including in the control center.</p>
      </header>
      <div className={styles.rows}>
        <div className={styles.row}>
          <div>
            <h3 id="notification-delivery">Pop-up notifications</h3>
            <p id="notification-delivery-help">
              Allow pop-ups and sounds. Pausing keeps your notification history and unread badges.
            </p>
          </div>
          <Switch
            aria-labelledby="notification-delivery"
            aria-describedby="notification-delivery-help"
            checked={controls.notifications}
            onCheckedChange={(notifications) => {
              setControls((current) => ({ ...current, notifications }));
              saved();
            }}
          />
        </div>
        {NOTIFICATION_KINDS.map((kind) => (
          <div className={styles.row} key={kind}>
            <div>
              <h3 id={`notification-kind-${kind}`}>{KIND_COPY[kind].label}</h3>
              <p id={`notification-kind-${kind}-help`}>
                {KIND_COPY[kind].description} Turning this off also hides its history and badges.
              </p>
            </div>
            <Switch
              aria-labelledby={`notification-kind-${kind}`}
              aria-describedby={`notification-kind-${kind}-help`}
              checked={controls.kinds[kind]}
              onCheckedChange={(enabled) => {
                setControls((current) => ({
                  ...current,
                  kinds: { ...current.kinds, [kind]: enabled },
                }));
                saved();
              }}
            />
          </div>
        ))}
        <div className={styles.row}>
          <div>
            <h3 id="notification-sound">Notification sounds</h3>
            <p id="notification-sound-help">
              Play a chime when pop-up notifications are allowed. Adjust the volume in the control
              center.
            </p>
          </div>
          <Switch
            aria-labelledby="notification-sound"
            aria-describedby="notification-sound-help"
            checked={!controls.deafened && controls.volume > 0}
            onCheckedChange={(enabled) => {
              setControls((current) => ({
                ...current,
                deafened: !enabled,
                volume: enabled && current.volume === 0 ? VOLUME.default : current.volume,
              }));
              saved();
            }}
          />
        </div>
      </div>
      {focused && (
        <p>Focus is active. Pop-ups, sounds and badges stay hidden until your session ends.</p>
      )}
      {!controls.notifications && (
        <p>Pop-up notifications and sounds are paused. Turn them on above to resume delivery.</p>
      )}
      <p role="status" aria-live="polite" className={styles.status}>
        {notice}
      </p>
    </section>
  );
}
