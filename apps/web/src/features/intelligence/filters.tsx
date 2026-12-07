"use client";

import {
  type InstrumentId,
  NEWS_CATEGORIES,
  type NewsCategory,
  type NewsOverview,
} from "@dexera/api-client";
import { Menu01Icon, TextAlignJustifyLeftIcon } from "@hugeicons/core-free-icons";
import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { NEWS_MARKETS, type RowStyle } from "@/lib/intelligence-view";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, symbolOf } from "./labels";

type Chip<Value extends string> = {
  value: Value | null;
  label: ReactNode;
  /** What a screen reader hears. */
  name: string;
  count?: number;
  lean?: "up" | "down";
};

/** One row of chips to tap; tapping the chosen one again clears it. */
function ChipRow<Value extends string>({
  id,
  label,
  chips,
  value,
  onChange,
}: {
  id: string;
  label: string;
  chips: Chip<Value>[];
  value: Value | null;
  onChange: (value: Value | null) => void;
}) {
  const reduced = useReducedMotion();
  return (
    <LayoutGroup id={id}>
      <ul className={styles.chipRow} aria-label={label}>
        {chips.map((chip) => {
          const chosen = chip.value === value;
          return (
            <li key={chip.value ?? "all"}>
              <button
                type="button"
                className={styles.filterChip}
                aria-pressed={chosen}
                aria-label={chip.count === undefined ? chip.name : `${chip.name}, ${chip.count}`}
                onClick={() => onChange(chosen ? null : chip.value)}
              >
                {chosen ? (
                  <motion.span
                    className={styles.chipSelection}
                    layoutId="chip"
                    transition={reduced ? { duration: 0 } : motionTokens.spring.morph}
                    aria-hidden="true"
                  />
                ) : null}
                <span className={styles.chipLabel} aria-hidden="true">
                  {chip.label}
                </span>
                {chip.count !== undefined ? (
                  <span className={styles.chipCount} data-direction={chip.lean} aria-hidden="true">
                    {chip.count}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </LayoutGroup>
  );
}

/** Topics with stories that day, busiest first; the chosen one stays even with none. */
export function TopicChips({
  overview,
  value,
  onChange,
}: {
  overview: NewsOverview | null;
  value: NewsCategory | null;
  onChange: (value: NewsCategory | null) => void;
}) {
  const counts = new Map(overview?.topics.map((topic) => [topic.category, topic.articles]));
  const shown = [...NEWS_CATEGORIES]
    .filter((category) => !overview || (counts.get(category) ?? 0) > 0 || category === value)
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  return (
    <ChipRow
      id="intelligence-topic"
      label="Topic"
      value={value}
      onChange={onChange}
      chips={[
        { value: null, label: "All topics", name: "All topics" },
        ...shown.map((category) => ({
          value: category,
          label: CATEGORY_LABELS[category],
          name: CATEGORY_LABELS[category],
          count: overview ? (counts.get(category) ?? 0) : undefined,
        })),
      ]}
    />
  );
}

/** Markets the day's stories may move, busiest first, with the way most of them lean. */
export function MarketChips({
  overview,
  value,
  onChange,
}: {
  overview: NewsOverview | null;
  value: InstrumentId | null;
  onChange: (value: InstrumentId | null) => void;
}) {
  const pulses = new Map(overview?.markets.map((market) => [market.instrument, market]));
  const shown = [...NEWS_MARKETS]
    .filter((market) => !overview || (pulses.get(market)?.articles ?? 0) > 0 || market === value)
    .sort((a, b) => (pulses.get(b)?.articles ?? 0) - (pulses.get(a)?.articles ?? 0));
  return (
    <ChipRow
      id="intelligence-market"
      label="Market"
      value={value}
      onChange={onChange}
      chips={[
        { value: null, label: "All markets", name: "All markets" },
        ...shown.map((market) => {
          const pulse = pulses.get(market);
          return {
            value: market,
            label: (
              <>
                <MarketLogo market={market} size={20} />
                {symbolOf(market)}
              </>
            ),
            name: symbolOf(market),
            count: pulse?.articles,
            lean: pulse && pulse.net > 0 ? "up" : pulse && pulse.net < 0 ? "down" : undefined,
          } satisfies Chip<InstrumentId>;
        }),
      ]}
    />
  );
}

const ROW_OPTIONS: { value: RowStyle; label: string; icon: typeof Menu01Icon }[] = [
  { value: "read", label: "Show topics and markets", icon: TextAlignJustifyLeftIcon },
  { value: "scan", label: "Headlines only", icon: Menu01Icon },
];

/** Two icons: rows with their topics and markets, or a headline a line. */
export function RowStyleToggle({
  value,
  onChange,
}: {
  value: RowStyle;
  onChange: (value: RowStyle) => void;
}) {
  return (
    <div className={styles.rowToggle} role="group" aria-label="Rows">
      {ROW_OPTIONS.map((option) => (
        <Tooltip key={option.value} content={option.label} appearance="compact">
          <button
            type="button"
            className={styles.rowToggleButton}
            aria-label={option.label}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            <Icon icon={option.icon} size={16} />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
