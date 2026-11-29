"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import {
  IconAction,
  SettingsBlock,
  SettingsFold,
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
      <SettingsGroup title="Notifications">
        <SettingsFold open={session !== null}>
          {session && (
            <SettingsRow
              label={`Focus: ${FOCUS_PRESETS[session.preset].label}`}
              hint={`Hidden until ${formatTime(session.until)}`}
            >
              <IconAction
                icon={Cancel01Icon}
                label="End session"
                onClick={() => setControls((current) => ({ ...current, focus: null }))}
              />
            </SettingsRow>
          )}
        </SettingsFold>
        <SettingsSwitch
          label="Pop-ups and sound"
          checked={controls.notifications}
          onChange={(notifications) => setControls((current) => ({ ...current, notifications }))}
        />
        {NOTIFICATION_KINDS.map((kind) => (
          <SettingsSwitch
            key={kind}
            label={KIND_COPY[kind].label}
            hint={KIND_COPY[kind].detail}
            checked={controls.kinds[kind]}
            onChange={(on) =>
              setControls((current) => ({ ...current, kinds: { ...current.kinds, [kind]: on } }))
            }
          />
        ))}
        <SettingsBlock>
          <VolumeMeter controls={controls} setControls={setControls} />
        </SettingsBlock>
      </SettingsGroup>
      <SettingsGroup title="Privacy">
        <SettingsSwitch
          label="Streaming mode"
          hint="Blurs private details while you share your screen"
          checked={controls.streaming}
          onChange={(streaming) => setControls((current) => ({ ...current, streaming }))}
        />
      </SettingsGroup>
    </>
  );
}
