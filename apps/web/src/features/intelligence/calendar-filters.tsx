"use client";

import {
  API_ENUMS,
  type CountryCurrency,
  type EconomicSector,
  type EventImportance,
  isOneOf,
} from "@dexera/api-client";
import {
  ArrowDown01Icon,
  Calendar03Icon,
  Cancel01Icon,
  LeftToRightListBulletIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useMemo, useRef, useState } from "react";
import { Input } from "@/components/arc/input/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Switch } from "@/components/arc/switch/switch";
import { Icon } from "@/components/icon/icon";
import {
  CALENDAR_RANGES,
  CALENDAR_VIEWS,
  type CalendarRange,
  type CalendarViewMode,
  MAJOR_ECONOMIES,
} from "@/lib/intelligence-view";
import styles from "./calendar.module.css";
import {
  availableCountries,
  countryName,
  IMPORTANCE_ORDER,
  IMPORTANCE_SHORT,
  isMajorPreset,
  RANGE_LABELS,
  SECTOR_LABELS,
} from "./calendar-model";
import { CountryFlag } from "./country-flag";

const PRESET_OPTIONS = (["yesterday", "today", "tomorrow", "this_week", "next_week"] as const).map(
  (value) => ({ value, label: RANGE_LABELS[value] }),
);

const VIEW_OPTIONS = [
  {
    value: "table",
    label: "Table",
    accessory: <Icon icon={LeftToRightListBulletIcon} size={14} />,
  },
  {
    value: "month",
    label: "Month",
    accessory: <Icon icon={Calendar03Icon} size={14} />,
  },
];

/** Visual 3-bar volatility indicator shared across filters, table rows and event detail. */
export function ImpactBars({ importance, label }: { importance: EventImportance; label?: string }) {
  const filled = importance === "high" ? 3 : importance === "medium" ? 2 : 1;
  return (
    <span
      className={styles.impactBars}
      data-importance={importance}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <span className={styles.impactBar} data-on={filled >= 1 || undefined} />
      <span className={styles.impactBar} data-on={filled >= 2 || undefined} />
      <span className={styles.impactBar} data-on={filled >= 3 || undefined} />
    </span>
  );
}

/** Toolbar for the Calendar tab: quick date presets, Table/Month view switcher, Impact,
 *  Country/Currency, Sector, Crypto toggle and instant search. */
export function CalendarFilters({
  view,
  range,
  countries,
  knownCountries,
  importance,
  sectors,
  includeCrypto,
  search,
  onView,
  onRange,
  onCountries,
  onImportance,
  onSectors,
  onIncludeCrypto,
  onSearch,
  onReset,
}: {
  view: CalendarViewMode;
  range: CalendarRange;
  countries: readonly string[];
  knownCountries: readonly CountryCurrency[];
  importance: readonly EventImportance[];
  sectors: readonly EconomicSector[];
  includeCrypto: boolean;
  search: string;
  onView: (next: CalendarViewMode) => void;
  onRange: (next: CalendarRange) => void;
  onCountries: (next: string[]) => void;
  onImportance: (next: EventImportance[]) => void;
  onSectors: (next: EconomicSector[]) => void;
  onIncludeCrypto: (next: boolean) => void;
  onSearch: (next: string) => void;
  onReset: () => void;
}) {
  const hasCustomFilters =
    !isMajorPreset(countries) ||
    importance.length !== 2 ||
    !importance.includes("high") ||
    !importance.includes("medium") ||
    sectors.length > 0 ||
    !includeCrypto ||
    search.trim().length > 0;

  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarTop}>
        {view === "table" ? (
          <SegmentedControl
            label="Date range"
            options={PRESET_OPTIONS}
            value={range === "day" ? "" : range}
            onValueChange={(next) => {
              if (isOneOf(CALENDAR_RANGES, next)) onRange(next);
            }}
          />
        ) : (
          <div className={styles.toolbarSpacer} />
        )}
        <SegmentedControl
          label="Calendar view"
          options={VIEW_OPTIONS}
          value={view}
          onValueChange={(next) => {
            if (isOneOf(CALENDAR_VIEWS, next)) onView(next);
          }}
        />
      </div>

      <div className={styles.toolbarFilters}>
        <ImpactMenu value={importance} onChange={onImportance} />
        <CountryMenu
          value={countries}
          known={knownCountries}
          includeCrypto={includeCrypto}
          onChange={onCountries}
          onIncludeCrypto={onIncludeCrypto}
        />
        <SectorMenu value={sectors} onChange={onSectors} />
        <div className={styles.searchWrap}>
          <Input
            label="Filter events"
            hideLabel
            type="search"
            placeholder="Filter events…"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        {hasCustomFilters ? (
          <button type="button" className={styles.resetButton} onClick={onReset}>
            <Icon icon={Cancel01Icon} size={13} />
            Reset
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ImpactMenu({
  value,
  onChange,
}: {
  value: readonly EventImportance[];
  onChange: (next: EventImportance[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (level: EventImportance) => {
    if (value.includes(level)) {
      onChange(value.filter((item) => item !== level));
    } else {
      onChange([...value, level]);
    }
  };
  const summary =
    value.length === 0 || value.length === IMPORTANCE_ORDER.length
      ? "All impact"
      : IMPORTANCE_ORDER.filter((level) => value.includes(level))
          .map((level) => IMPORTANCE_SHORT[level])
          .join(", ");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={styles.filterBtn}
          data-active={value.length > 0 && value.length < 3 ? "" : undefined}
          aria-label={`Impact: ${summary}`}
        >
          <span>{summary}</span>
          <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={styles.menu} aria-label="Impact">
        <ul className={styles.menuList}>
          <li>
            <button
              type="button"
              className={styles.menuOption}
              aria-pressed={value.length === 0 || value.length === IMPORTANCE_ORDER.length}
              onClick={() => {
                onChange([]);
                setOpen(false);
              }}
            >
              <span>All impact</span>
              {value.length === 0 || value.length === IMPORTANCE_ORDER.length ? (
                <Icon icon={Tick02Icon} size={14} />
              ) : null}
            </button>
          </li>
          {IMPORTANCE_ORDER.map((level) => {
            const active = value.includes(level);
            return (
              <li key={level}>
                <button
                  type="button"
                  className={styles.menuOption}
                  aria-pressed={active}
                  onClick={() => toggle(level)}
                >
                  <span className={styles.menuOptionLabel}>
                    <ImpactBars importance={level} />
                    <span>{IMPORTANCE_SHORT[level]}</span>
                  </span>
                  {active ? <Icon icon={Tick02Icon} size={14} /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function CountryMenu({
  value,
  known,
  includeCrypto,
  onChange,
  onIncludeCrypto,
}: {
  value: readonly string[];
  known: readonly CountryCurrency[];
  includeCrypto: boolean;
  onChange: (next: string[]) => void;
  onIncludeCrypto: (next: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const options = useMemo(() => availableCountries(known), [known]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (item) =>
        item.country.toLowerCase().includes(q) ||
        item.currency.toLowerCase().includes(q) ||
        countryName(item.country).toLowerCase().includes(q),
    );
  }, [options, query]);

  const major = isMajorPreset(value);
  const summary =
    value.length === 0
      ? "All economies"
      : major
        ? "Major economies"
        : value.length <= 2
          ? value.join(", ")
          : `${value[0]} +${value.length - 1}`;

  const toggle = (code: string) => {
    if (value.includes(code)) onChange(value.filter((item) => item !== code));
    else onChange([...value, code]);
  };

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
          className={styles.filterBtn}
          data-active={value.length > 0 ? "" : undefined}
          aria-label={`Economies: ${summary}`}
        >
          <span>{summary}</span>
          <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={styles.menuWide}
        aria-label="Economies"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <div className={styles.menuSearch}>
          <Input
            ref={inputRef}
            label="Find country or currency"
            hideLabel
            type="search"
            placeholder="Find country or currency…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className={styles.menuPresets}>
          <button
            type="button"
            className={styles.presetChip}
            aria-pressed={major}
            onClick={() => onChange([...MAJOR_ECONOMIES])}
          >
            Major
          </button>
          <button
            type="button"
            className={styles.presetChip}
            aria-pressed={value.length === 0}
            onClick={() => onChange([])}
          >
            All
          </button>
          <Switch label="Crypto" checked={includeCrypto} onCheckedChange={onIncludeCrypto} />
        </div>
        <ul className={styles.menuListScroll}>
          {shown.map((item) => {
            const active = value.includes(item.country);
            return (
              <li key={item.country}>
                <button
                  type="button"
                  className={styles.menuOption}
                  aria-pressed={active}
                  onClick={() => toggle(item.country)}
                >
                  <span className={styles.menuOptionLabel}>
                    <CountryFlag country={item.country} size="sm" />
                    <span className={styles.codeTag}>{item.currency}</span>
                    <span className={styles.countryLabel}>{countryName(item.country)}</span>
                  </span>
                  {active ? <Icon icon={Tick02Icon} size={14} /> : null}
                </button>
              </li>
            );
          })}
          {shown.length === 0 ? <li className={styles.menuEmpty}>No matching economies</li> : null}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function SectorMenu({
  value,
  onChange,
}: {
  value: readonly EconomicSector[];
  onChange: (next: EconomicSector[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (sector: EconomicSector) => {
    if (value.includes(sector)) onChange(value.filter((item) => item !== sector));
    else onChange([...value, sector]);
  };
  const summary =
    value.length === 0
      ? "All sectors"
      : value.length === 1
        ? SECTOR_LABELS[value[0]!]
        : `${SECTOR_LABELS[value[0]!]} +${value.length - 1}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={styles.filterBtn}
          data-active={value.length > 0 ? "" : undefined}
          aria-label={`Sector: ${summary}`}
        >
          <span>{summary}</span>
          <Icon icon={ArrowDown01Icon} size={14} className={styles.filterCaret} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={styles.menu} aria-label="Sector">
        <ul className={styles.menuListScroll}>
          <li>
            <button
              type="button"
              className={styles.menuOption}
              aria-pressed={value.length === 0}
              onClick={() => {
                onChange([]);
                setOpen(false);
              }}
            >
              <span>All sectors</span>
              {value.length === 0 ? <Icon icon={Tick02Icon} size={14} /> : null}
            </button>
          </li>
          {API_ENUMS.EconomicSector.map((sector) => {
            const active = value.includes(sector);
            return (
              <li key={sector}>
                <button
                  type="button"
                  className={styles.menuOption}
                  aria-pressed={active}
                  onClick={() => toggle(sector)}
                >
                  <span>{SECTOR_LABELS[sector]}</span>
                  {active ? <Icon icon={Tick02Icon} size={14} /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
