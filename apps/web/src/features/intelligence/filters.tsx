"use client";

import {
  type InstrumentId,
  NEWS_CATEGORIES,
  type NewsCategory,
  type NewsOverview,
} from "@dexera/api-client";
import {
  ArrowDown01Icon,
  Cancel01Icon,
  Menu01Icon,
  TextAlignJustifyLeftIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { NEWS_MARKETS, type RowStyle } from "@/lib/intelligence-view";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, symbolOf } from "./labels";

type Option<Value extends string> = {
  value: Value;
  label: string;
  icon?: ReactNode;
  /** Stories that day; unknown while the day's counts load. */
  count?: number;
  lean?: "up" | "down";
};

/** A filter that picks one value or none: a button naming the choice, a list of the day's values
 *  busiest first with their share, and a cross that clears it. */
function FilterMenu<Value extends string>({
  name,
  every,
  options,
  value,
  onChange,
}: {
  /** "Topic" or "Market". */
  name: string;
  /** "All topics": the choice that clears the filter. */
  every: string;
  options: Option<Value>[];
  value: Value | null;
  onChange: (value: Value | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const chosen = options.find((option) => option.value === value) ?? null;
  const most = Math.max(1, ...options.map((option) => option.count ?? 0));

  const pick = (next: Value | null) => {
    onChange(next);
    setOpen(false);
  };

  /** Up and down move through the list, Home and End jump to its ends. */
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === "ArrowDown"
        ? Math.min(buttons.length - 1, at + 1)
        : event.key === "ArrowUp"
          ? Math.max(0, at - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <div className={styles.filter} data-active={chosen ? "" : undefined}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={styles.filterButton}
            aria-label={chosen ? `${name}: ${chosen.label}` : `${name}: ${every.toLowerCase()}`}
          >
            {chosen?.icon}
            <span>{chosen ? chosen.label : name}</span>
            <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className={styles.filterMenu}
          aria-label={name}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
          }}
        >
          <ul ref={list} className={styles.filterOptions} onKeyDown={onKeyDown}>
            <li>
              <button
                type="button"
                className={styles.filterOption}
                aria-pressed={value === null}
                onClick={() => pick(null)}
              >
                <span className={styles.filterOptionLabel}>{every}</span>
                <Icon icon={Tick02Icon} size={16} className={styles.filterTick} />
              </button>
            </li>
            {options.map((option) => (
              <li key={option.value}>
                <button
                  type="button"
                  className={styles.filterOption}
                  aria-pressed={option.value === value}
                  aria-label={
                    option.count === undefined
                      ? option.label
                      : `${option.label}, ${option.count} ${option.count === 1 ? "story" : "stories"}`
                  }
                  onClick={() => pick(option.value)}
                >
                  <span className={styles.filterOptionLabel} aria-hidden="true">
                    {option.icon}
                    {option.label}
                  </span>
                  {option.count !== undefined ? (
                    <>
                      <span className={styles.filterShare} aria-hidden="true">
                        <span style={{ inlineSize: `${(option.count / most) * 100}%` }} />
                      </span>
                      <span
                        className={styles.filterCount}
                        data-direction={option.lean}
                        aria-hidden="true"
                      >
                        {option.count}
                      </span>
                    </>
                  ) : null}
                  <Icon icon={Tick02Icon} size={16} className={styles.filterTick} />
                </button>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
      {chosen ? (
        <button
          type="button"
          className={styles.filterClear}
          aria-label={`Show ${every.toLowerCase()}`}
          onClick={() => onChange(null)}
        >
          <Icon icon={Cancel01Icon} size={14} />
        </button>
      ) : null}
    </div>
  );
}

/** Topics with stories that day, busiest first; the chosen one stays even with none. */
export function TopicFilter({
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
    <FilterMenu
      name="Topic"
      every="All topics"
      value={value}
      onChange={onChange}
      options={shown.map((category) => ({
        value: category,
        label: CATEGORY_LABELS[category],
        count: overview ? (counts.get(category) ?? 0) : undefined,
      }))}
    />
  );
}

/** Markets the day's stories may move, busiest first, with the way most of them lean. */
export function MarketFilter({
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
    <FilterMenu
      name="Market"
      every="All markets"
      value={value}
      onChange={onChange}
      options={shown.map((market) => {
        const pulse = pulses.get(market);
        return {
          value: market,
          label: symbolOf(market),
          icon: <MarketLogo market={market} size={20} />,
          count: overview ? (pulse?.articles ?? 0) : undefined,
          lean: pulse && pulse.net > 0 ? "up" : pulse && pulse.net < 0 ? "down" : undefined,
        } satisfies Option<InstrumentId>;
      })}
    />
  );
}

const ROW_OPTIONS: {
  value: RowStyle;
  label: string;
  icon: typeof Menu01Icon;
}[] = [
  {
    value: "read",
    label: "Show topics and markets",
    icon: TextAlignJustifyLeftIcon,
  },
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
