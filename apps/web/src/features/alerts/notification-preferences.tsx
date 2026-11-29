"use client";

import { Button } from "@/components/arc/button/button";
import {
  SettingsBlock,
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from "@/components/settings-list/settings-list";
import { formatTime } from "@/lib/time";
import { FOCUS_PRESETS, NOTIFICATION_KINDS } from "@/lib/ui-preferences";
import { useAlerts } from "./alerts-provider";
import { KIND_COPY } from "./preferences-copy";
import { VolumeMeter } from "./volume-meter";

/**
 * The control center's lasting settings as a page. Both read and write the provider's
 * `controls`, so either shows the other's changes at once.
 */
export function NotificationPreferences() {
  const { controls, focused, setControls } = useAlerts();
  const session = focused ? controls.focus : null;
  return (
    <>
      <SettingsGroup
        title="Notifications"
        description="Saved in this browser. The control center in your account menu changes the same settings."
      >
        {session && (
          <SettingsRow
            label={`Focus: ${FOCUS_PRESETS[session.preset].label}`}
            hint={`Notifications are hidden until ${formatTime(session.until)}.`}
          >
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setControls((current) => ({ ...current, focus: null }))}
            >
              End session
            </Button>
          </SettingsRow>
        )}
        <SettingsSwitch
          label="Pop-ups and sound"
          hint="Turn off to pause both. Notifications still collect in your account menu."
          checked={controls.notifications}
          onChange={(notifications) => setControls((current) => ({ ...current, notifications }))}
        />
        {NOTIFICATION_KINDS.map((kind) => (
          <SettingsSwitch
            key={kind}
            label={KIND_COPY[kind].label}
            hint={`${KIND_COPY[kind].detail}.`}
            checked={controls.kinds[kind]}
            onChange={(on) =>
              setControls((current) => ({ ...current, kinds: { ...current.kinds, [kind]: on } }))
            }
          />
        ))}
      </SettingsGroup>
      <SettingsGroup title="Sound">
        <SettingsBlock>
          <VolumeMeter controls={controls} setControls={setControls} />
        </SettingsBlock>
      </SettingsGroup>
      <SettingsGroup title="Screen sharing">
        <SettingsSwitch
          label="Streaming mode"
          hint="Blurs your email, alert messages and quoted chat while you share your screen."
          checked={controls.streaming}
          onChange={(streaming) => setControls((current) => ({ ...current, streaming }))}
        />
      </SettingsGroup>
    </>
  );
}
