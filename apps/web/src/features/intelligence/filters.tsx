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
import { Input } from "@/components/arc/input/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { NEWS_MARKETS, type RowStyle } from "@/lib/intelligence-view";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, leanOf, type NetLean, storyCount, symbolOf } from "./labels";
import { matching } from "./rank";

type Option<Value extends string> = {
  value: Value;
  label: string;
  icon?: ReactNode;
  /** Stories that day; unknown while the day's counts load. */
  count?: number;
  lean?: NetLean;
};

/** Labels shown on the button before the rest are counted. */
const NAMED = 1;
/** Icons stacked on the button. */
const STACKED = 3;

/** A filter that picks any number of values, none meaning all: a button naming the choice, a list
 *  of the day's values busiest first with their share, and a cross that clears it. Picking a value
 *  keeps the list open for the next; "All" clears and closes it. With `search`, a field above the
 *  list narrows it as the person types, and Enter picks the first match. Without `every`, it picks
 *  exactly one value and closes on it. */
function FilterMenu<Value extends string>({
  name,
  every,
  search,
  options,
  value,
  onChange,
}: {
  /** "Topic" or "Market". */
  name: string;
  /** "All topics": the choice that clears the filter. None picks exactly one value. */
  every?: string;
  /** "Find a market": the search field's label, for a list too long to scan. */
  search?: string;
  options: Option<Value>[];
  value: Value[];
  onChange: (value: Value[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const shown = matching(options, (option) => option.label, query);
  const chosen = options.filter((option) => value.includes(option.value));
  const most = Math.max(1, ...options.map((option) => option.count ?? 0));
  const labels = chosen.map((option) => option.label);
  const icons = chosen.flatMap((option) => (option.icon ? [option.icon] : [])).slice(0, STACKED);

  const single = every === undefined;
  const toggle = (next: Value) => {
    if (single) {
      onChange([next]);
      setOpen(false);
      setQuery("");
      return;
    }
    onChange(value.includes(next) ? value.filter((item) => item !== next) : [...value, next]);
  };

  /** Up and down move through the list, Home and End jump to its ends. */
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    // Up from the top of the list goes back to the search.
    if (search && event.key === "ArrowUp" && at === 0) {
      event.preventDefault();
      field.current?.focus();
      return;
    }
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

  /** Down moves into the list at its first match, Enter picks that match. */
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const first = shown[0];
    if (event.key === "ArrowDown") {
      event.preventDefault();
      list.current
        ?.querySelector<HTMLButtonElement>(first && !single ? "li + li button" : "button")
        ?.focus();
    } else if (event.key === "Enter" && query.trim() && first) {
      event.preventDefault();
      toggle(first.value);
      setQuery("");
    }
  };

  return (
    <div className={styles.filter} data-active={chosen.length && !single ? "" : undefined}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            className={styles.filterButton}
            aria-label={`${name}: ${chosen.length ? labels.join(", ") : (every ?? name).toLowerCase()}`}
          >
            {icons.length ? (
              <span className={styles.filterIcons} aria-hidden="true">
                {icons}
              </span>
            ) : null}
            <span>{chosen.length ? labels.slice(0, NAMED).join(", ") : name}</span>
            {chosen.length > NAMED ? (
              <span className={styles.filterMore} aria-hidden="true">
                +{chosen.length - NAMED}
              </span>
            ) : null}
            <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className={styles.filterMenu}
          aria-label={name}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (search) field.current?.focus();
            else list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
          }}
        >
          {search ? (
            <div className={styles.filterSearch}>
              <Input
                ref={field}
                label={search}
                hideLabel
                type="search"
                placeholder={search}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onSearchKeyDown}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
          ) : null}
          <ul ref={list} className={styles.filterOptions} onKeyDown={onKeyDown}>
            {single ? null : (
              <li>
                <button
                  type="button"
                  className={styles.filterOption}
                  data-every=""
                  aria-pressed={value.length === 0}
                  onClick={() => {
                    onChange([]);
                    setOpen(false);
                  }}
                >
                  <Icon icon={Tick02Icon} size={16} className={styles.filterTick} />
                  <span className={styles.filterOptionLabel}>{every}</span>
                </button>
              </li>
            )}
            {shown.map((option) => (
              <li key={option.value}>
                <button
                  type="button"
                  className={styles.filterOption}
                  aria-pressed={value.includes(option.value)}
                  aria-label={
                    option.count === undefined
                      ? option.label
                      : `${option.label}, ${storyCount(option.count)}`
                  }
                  onClick={() => toggle(option.value)}
                >
                  <span className={styles.filterCheck} aria-hidden="true">
                    <Icon icon={Tick02Icon} size={12} />
                  </span>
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
                </button>
              </li>
            ))}
            {shown.length ? null : (
              <li className={styles.filterNone} role="status">
                No match for “{query.trim()}”
              </li>
            )}
          </ul>
        </PopoverContent>
      </Popover>
      {chosen.length && every ? (
        <button
          type="button"
          className={styles.filterClear}
          aria-label={`Show ${every.toLowerCase()}`}
          onClick={() => onChange([])}
        >
          <Icon icon={Cancel01Icon} size={14} />
        </button>
      ) : null}
    </div>
  );
}

/** Topics with stories that day, busiest first; chosen ones stay even with none. */
export function TopicFilter({
  overview,
  value,
  onChange,
}: {
  overview: NewsOverview | null;
  value: NewsCategory[];
  onChange: (value: NewsCategory[]) => void;
}) {
  const counts = new Map(overview?.topics.map((topic) => [topic.category, topic.articles]));
  const shown = [...NEWS_CATEGORIES]
    .filter((category) => !overview || (counts.get(category) ?? 0) > 0 || value.includes(category))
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

/** Markets the day's stories may move, busiest first, with the way most of them lean. With
 *  `everyMarket`, the quiet ones follow. */
export function MarketFilter({
  overview,
  value,
  onChange,
  name = "Market",
  everyMarket = false,
}: {
  overview: NewsOverview | null;
  value: InstrumentId[];
  onChange: (value: InstrumentId[]) => void;
  name?: string;
  everyMarket?: boolean;
}) {
  const pulses = new Map(overview?.markets.map((market) => [market.instrument, market]));
  const shown = [...NEWS_MARKETS]
    .filter(
      (market) =>
        everyMarket ||
        !overview ||
        (pulses.get(market)?.articles ?? 0) > 0 ||
        value.includes(market),
    )
    .sort((a, b) => (pulses.get(b)?.articles ?? 0) - (pulses.get(a)?.articles ?? 0));
  return (
    <FilterMenu
      name={name}
      every="All markets"
      search="Find a market"
      value={value}
      onChange={onChange}
      options={shown.map((market) => {
        const pulse = pulses.get(market);
        return {
          value: market,
          label: symbolOf(market),
          icon: <MarketLogo key={market} market={market} size={20} />,
          count: overview ? (pulse?.articles ?? 0) : undefined,
          lean: pulse ? leanOf(pulse.net) : undefined,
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

/** One market of those Intelligence follows, picked from the same searchable list as the
 *  filters. */
export function MarketPicker({
  value,
  onChange,
}: {
  value: InstrumentId;
  onChange: (value: InstrumentId) => void;
}) {
  return (
    <FilterMenu
      name="Market"
      search="Find a market"
      value={[value]}
      onChange={([next]) => {
        if (next) onChange(next);
      }}
      options={NEWS_MARKETS.map((market) => ({
        value: market,
        label: symbolOf(market),
        icon: <MarketLogo key={market} market={market} size={20} />,
      }))}
    />
  );
}
