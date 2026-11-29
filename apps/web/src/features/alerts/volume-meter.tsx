"use client";

import {
  VolumeHighIcon,
  VolumeLowIcon,
  VolumeMute01Icon,
  VolumeOffIcon,
} from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icon/icon";
import { Swap } from "@/components/swap/swap";
import { type Controls, VOLUME } from "@/lib/ui-preferences";
import { playChime } from "./chime";
import styles from "./control-center.module.css";
import { LevelMeter } from "./level-meter";
import type { SetControls } from "./preferences-copy";

/** The chime's volume; its icon deafens. In the control center and on the settings page. */
export function VolumeMeter({
  controls,
  setControls,
}: {
  controls: Controls;
  setControls: SetControls;
}) {
  const icon = controls.deafened
    ? "deafened"
    : controls.volume === 0
      ? "mute"
      : controls.volume < 50
        ? "low"
        : ("high" as const);
  const glyph = {
    deafened: VolumeOffIcon,
    mute: VolumeMute01Icon,
    low: VolumeLowIcon,
    high: VolumeHighIcon,
  }[icon];
  return (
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
          <Swap id={icon}>
            <Icon icon={glyph} size={16} />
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
      onChange={(volume) => setControls((current) => ({ ...current, volume, deafened: false }))}
      onCommit={(volume) => {
        setControls((current) => ({ ...current, deafened: false }));
        playChime(volume);
      }}
    />
  );
}
