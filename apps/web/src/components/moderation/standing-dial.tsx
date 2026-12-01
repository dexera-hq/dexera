"use client";

import type { IconSvgElement } from "@hugeicons/react";
import type { ReactNode } from "react";
import { ElasticSlider } from "@/components/arc/elastic-slider/elastic-slider";
import { TextMorph } from "@/components/arc/text-morph/text-morph";
import { Hero } from "@/components/steps/steps";
import type { Stop } from "./standing";
import styles from "./standing-dial.module.css";

/**
 * Where someone stands, as a scale to drag along under their picture, which wears what it would
 * do. Nothing happens until it is confirmed.
 */
export function StandingDial({
  label,
  picture,
  mark,
  stops,
  value,
  onChange,
  name = stops[value]?.name ?? "",
}: {
  /** For assistive technology; the stop's name shows under the picture. */
  label: string;
  picture: ReactNode;
  mark: IconSvgElement | undefined;
  stops: readonly Stop[];
  value: number;
  onChange: (value: number) => void;
  /** Where the dial stands, when the stop's own name does not say it. */
  name?: string;
}) {
  const tone = stops[value]?.tone ?? "neutral";
  return (
    <>
      <Hero picture={picture} tone={tone} mark={mark}>
        <TextMorph as="p" className={styles.readout ?? ""}>
          {name}
        </TextMorph>
      </Hero>
      <div className={styles.dial} data-tone={tone}>
        <ElasticSlider
          label={label}
          min={0}
          max={stops.length - 1}
          largeStep={1}
          tag={false}
          value={value}
          onValueChange={onChange}
          marks={stops.map((stop, index) => ({ value: index, label: stop.mark }))}
          format={(index) => stops[index]?.name ?? ""}
        />
      </div>
    </>
  );
}
