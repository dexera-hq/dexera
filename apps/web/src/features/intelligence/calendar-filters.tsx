"use client";

import {
  API_ENUMS,
  type CountryCurrency,
  type EconomicSector,
  type EventImportance,
} from "@dexera/api-client";
import {
  ArrowDown01Icon,
  BitcoinIcon,
  FilterResetIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { Input } from "@/components/arc/input/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/arc/toggle-group/toggle-group";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { type CalendarPrefs, MAJOR_ECONOMIES } from "@/lib/intelligence-view";
import styles from "./calendar.module.css";
import {
  availableCountries,
  countryName,
  IMPORTANCE_ORDER,
  IMPORTANCE_SHORT,
  SECTOR_LABELS,
} from "./calendar-model";
import { ImpactBars, SECTOR_ICONS } from "./calendar-parts";
import { CountryFlag } from "./country-flag";

/** The economy picker's mark for crypto schedules. */
const CRYPTO = "crypto";

const MAJOR_SET = new Set<string>(MAJOR_ECONOMIES);

/**
 * The calendar's filters in one row: impact levels as a toggle strip, economies and topics as
 * pickers whose trigger shows what is picked, then search. Picking everything in a picker is
 * the same as not filtering, so there is no separate "all" option.
 */
export function CalendarFilters({
  prefs,
  known,
  search,
  filtered,
  onPrefs,
  onSearch,
  onReset,
  end,
}: {
  prefs: CalendarPrefs;
  /** The economies the API has listed so far, added to the major ones. */
  known: readonly CountryCurrency[];
  search: string;
  /** The filters or search narrow the calendar beyond how it opens, so reset is offered. */
  filtered: boolean;
  onPrefs: (patch: Partial<CalendarPrefs>) => void;
  onSearch: (next: string) => void;
  onReset: () => void;
  /** Shown after search, at the row's end. */
  end?: ReactNode;
}) {
  return (
    <div className={styles.filters}>
      <div className={styles.filterControls}>
        <ImpactStrip value={prefs.importance} onChange={(importance) => onPrefs({ importance })} />
        <EconomyMenu
          value={prefs.countries}
          known={known}
          crypto={prefs.crypto}
          onChange={(countries) => onPrefs({ countries })}
          onCrypto={(crypto) => onPrefs({ crypto })}
        />
        <TopicMenu value={prefs.sectors} onChange={(sectors) => onPrefs({ sectors })} />
      </div>
      {filtered ? (
        <Tooltip content="Reset filters" appearance="compact">
          <button
            type="button"
            className={styles.resetButton}
            aria-label="Reset filters"
            onClick={onReset}
          >
            <Icon icon={FilterResetIcon} size={16} />
          </button>
        </Tooltip>
      ) : null}
      <label className={styles.search}>
        <Icon icon={Search01Icon} size={15} className={styles.searchIcon} />
        <input
          className={styles.searchInput}
          type="search"
          aria-label="Filter events"
          placeholder="Find an event"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </label>
      {end}
    </div>
  );
}

/** High, medium and low as one strip. None pressed would show nothing, so the last stays on. */
function ImpactStrip({
  value,
  onChange,
}: {
  value: readonly EventImportance[];
  onChange: (next: EventImportance[]) => void;
}) {
  const pressed = value.length === 0 ? IMPORTANCE_ORDER : value;
  return (
    <ToggleGroup
      type="multiple"
      size="sm"
      label="Impact"
      className={styles.impactStrip}
      value={pressed}
      onValueChange={(next) => {
        const levels = IMPORTANCE_ORDER.filter((level) => next.includes(level));
        if (levels.length === 0) return;
        onChange(levels.length === IMPORTANCE_ORDER.length ? [] : levels);
      }}
    >
      {IMPORTANCE_ORDER.map((level) => (
        <ToggleGroupItem key={level} value={level} label={`${IMPORTANCE_SHORT[level]} impact`}>
          <ImpactBars importance={level} />
          <span className={styles.impactText}>{IMPORTANCE_SHORT[level]}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** One row of the pickers: a checkbox, then what it stands for. */
function CheckRow({
  label,
  checked,
  disabled,
  onToggle,
  children,
}: {
  label: string;
  checked: boolean | "indeterminate";
  disabled?: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <label className={styles.checkRow} data-disabled={disabled || undefined}>
      <Checkbox
        className={styles.checkBox}
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onToggle}
      />
      {children}
    </label>
  );
}

/** How many picked items a trigger draws before it counts the rest. */
const TRIGGER_MARKS = 3;

/**
 * Every economy in one picker: crypto schedules, the major economies, then the rest. Picking
 * every country stores no country filter. One country always stays picked, since an empty list
 * already means all of them.
 */
function EconomyMenu({
  value,
  known,
  crypto,
  onChange,
  onCrypto,
}: {
  value: readonly string[];
  known: readonly CountryCurrency[];
  crypto: boolean;
  onChange: (next: string[]) => void;
  onCrypto: (next: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const options = useMemo(() => availableCountries(known), [known]);
  const codes = useMemo(() => options.map((item) => item.country), [options]);
  const all = value.length === 0;
  const picked = useMemo(() => new Set<string>(all ? codes : value), [all, codes, value]);
  const pickedCodes = codes.filter((code) => picked.has(code));
  const majors = codes.filter((code) => MAJOR_SET.has(code));
  const others = codes.filter((code) => !MAJOR_SET.has(code));

  const commit = (next: Set<string>) => {
    if (next.size === 0) return;
    if (codes.every((code) => next.has(code))) onChange([]);
    else onChange(codes.filter((code) => next.has(code)));
  };
  const toggle = (code: string) => {
    const next = new Set(picked);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    commit(next);
  };
  const toggleGroup = (group: readonly string[]) => {
    const next = new Set(picked);
    const full = group.every((code) => next.has(code));
    for (const code of group) {
      if (full) next.delete(code);
      else next.add(code);
    }
    commit(next);
  };
  const groupState = (group: readonly string[]) => {
    const count = group.filter((code) => picked.has(code)).length;
    return count === group.length ? true : count === 0 ? false : ("indeterminate" as const);
  };
  const lastOnly = (group: readonly string[]) =>
    group.length > 0 && group.every((code) => picked.has(code)) && picked.size === group.length;

  const q = query.trim().toLowerCase();
  const matches = (item: CountryCurrency) =>
    item.country.toLowerCase().includes(q) ||
    item.currency.toLowerCase().includes(q) ||
    countryName(item.country).toLowerCase().includes(q);
  const shown = q ? options.filter(matches) : options;
  const cryptoShown = !q || "crypto bitcoin".includes(q);

  const marks = [...pickedCodes, ...(crypto ? [CRYPTO] : [])];
  const drawn = marks.slice(0, TRIGGER_MARKS);
  const rest = marks.length - drawn.length;
  const summary = all
    ? `All ${codes.length} economies`
    : pickedCodes.length === 1
      ? countryName(pickedCodes[0] ?? "")
      : `${pickedCodes.length} economies`;

  const row = (item: CountryCurrency) => {
    const on = picked.has(item.country);
    return (
      <li key={item.country}>
        <CheckRow
          label={countryName(item.country)}
          checked={on}
          disabled={on && picked.size === 1}
          onToggle={() => toggle(item.country)}
        >
          <CountryFlag country={item.country} size="sm" />
          <span className={styles.checkLabel}>{countryName(item.country)}</span>
          <span className={styles.codeTag}>{item.currency}</span>
        </CheckRow>
      </li>
    );
  };
  const group = (title: string, items: readonly string[]) => (
    <li className={styles.checkGroup}>
      <CheckRow
        label={title}
        checked={groupState(items)}
        disabled={lastOnly(items)}
        onToggle={() => toggleGroup(items)}
      >
        <span className={styles.checkGroupLabel}>{title}</span>
      </CheckRow>
    </li>
  );

  return (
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
          className={styles.pickerButton}
          aria-label={`Economies: ${summary}${crypto ? " and crypto" : ""}`}
        >
          <span className={styles.markStack} aria-hidden="true">
            {drawn.map((code) =>
              code === CRYPTO ? (
                <span key={code} className={styles.markCrypto}>
                  <Icon icon={BitcoinIcon} size={12} />
                </span>
              ) : (
                <CountryFlag key={code} country={code} size="sm" />
              ),
            )}
          </span>
          {rest > 0 ? <span className={styles.markRest}>+{rest}</span> : null}
          <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={styles.pickerMenu}
        aria-label="Economies"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <Input
          ref={inputRef}
          label="Find country or currency"
          hideLabel
          type="search"
          placeholder="Find country or currency"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <ul className={styles.checkList}>
          {q ? null : (
            <li className={styles.checkGroup}>
              <CheckRow
                label="Select all economies"
                checked={all ? true : "indeterminate"}
                disabled={all}
                onToggle={() => onChange([])}
              >
                <span className={styles.checkGroupLabel}>Select all</span>
              </CheckRow>
            </li>
          )}
          {cryptoShown ? (
            <li>
              <CheckRow
                label="Crypto schedules"
                checked={crypto}
                onToggle={() => onCrypto(!crypto)}
              >
                <span className={styles.markCrypto}>
                  <Icon icon={BitcoinIcon} size={12} />
                </span>
                <span className={styles.checkLabel}>Crypto schedules</span>
              </CheckRow>
            </li>
          ) : null}
          {q ? (
            shown.map(row)
          ) : (
            <>
              {group("Major economies", majors)}
              {options.filter((item) => MAJOR_SET.has(item.country)).map(row)}
              {others.length > 0 ? group("Other economies", others) : null}
              {options.filter((item) => !MAJOR_SET.has(item.country)).map(row)}
            </>
          )}
          {q && shown.length === 0 && !cryptoShown ? (
            <li className={styles.menuEmpty}>No matching economies</li>
          ) : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** Topics as checkboxes with their icons. Picking every topic stores no topic filter. */
function TopicMenu({
  value,
  onChange,
}: {
  value: readonly EconomicSector[];
  onChange: (next: EconomicSector[]) => void;
}) {
  const topics = API_ENUMS.EconomicSector;
  const all = value.length === 0;
  const picked = new Set<EconomicSector>(all ? topics : value);
  const toggle = (sector: EconomicSector) => {
    const next = new Set(picked);
    if (next.has(sector)) next.delete(sector);
    else next.add(sector);
    if (next.size === 0) return;
    onChange(next.size === topics.length ? [] : topics.filter((item) => next.has(item)));
  };
  const first = value[0];
  const summary =
    first === undefined
      ? "All topics"
      : value.length === 1
        ? SECTOR_LABELS[first]
        : `${SECTOR_LABELS[first]} +${value.length - 1}`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={styles.pickerButton}
          data-active={first !== undefined || undefined}
          aria-label={`Topics: ${summary}`}
        >
          {first !== undefined ? <Icon icon={SECTOR_ICONS[first]} size={14} /> : null}
          <span className={styles.topicSummary}>{summary}</span>
          <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={styles.topicMenu} aria-label="Topics">
        <ul className={styles.checkList}>
          <li className={styles.checkGroup}>
            <CheckRow
              label="Select all topics"
              checked={all ? true : "indeterminate"}
              disabled={all}
              onToggle={() => onChange([])}
            >
              <span className={styles.checkGroupLabel}>Select all</span>
            </CheckRow>
          </li>
        </ul>
        <ul className={styles.topicGrid}>
          {topics.map((sector) => {
            const on = picked.has(sector);
            return (
              <li key={sector}>
                <CheckRow
                  label={SECTOR_LABELS[sector]}
                  checked={on}
                  disabled={on && picked.size === 1}
                  onToggle={() => toggle(sector)}
                >
                  <Icon icon={SECTOR_ICONS[sector]} size={15} className={styles.checkIcon} />
                  <span className={styles.checkLabel}>{SECTOR_LABELS[sector]}</span>
                </CheckRow>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
