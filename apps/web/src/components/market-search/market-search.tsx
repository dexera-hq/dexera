"use client";

import {
  type Instrument,
  type InstrumentId,
  type InstrumentKind,
  isOneOf,
} from "@dexera/api-client";
import { useId, useMemo, useState } from "react";
import type { CommandItem } from "@/components/arc/command-palette/command-palette";
import { CommandDialog } from "@/components/command-dialog/command-dialog";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { GooeyNav } from "@/components/rare/gooey-nav/gooey-nav";
import { marketName } from "@/lib/market-format";
import { keysOf } from "@/lib/records";
import styles from "./market-search.module.css";
import { DELISTED_TAG, rankMarket } from "./rank";

const ALL = "all";
type KindFilter = InstrumentKind | typeof ALL;

/** Each kind's name as a filter and a results group, in filter order. */
const GROUP = {
  perpetual: "Perpetuals",
  spot: "Spot",
} as const satisfies Record<InstrumentKind, string>;

/** The type filter: All, then every kind. */
const KINDS: readonly { id: KindFilter; label: string }[] = [
  { id: ALL, label: "All" },
  ...keysOf(GROUP).map((id) => ({ id, label: GROUP[id] })),
];
const KIND_FILTERS = KINDS.map((kind) => kind.id);

/** What the row says the instrument is, such as "Bitcoin perpetual" or "Bitcoin / USDC". */
function describe(instrument: Instrument): string {
  return instrument.kind === "perpetual"
    ? `${instrument.name} perpetual`
    : `${instrument.name} / ${instrument.quote}`;
}

/** The results group of markets no longer listed, after the listed ones. */
const DELISTED_GROUP = "Delisted, history only";

/** A market as a search result, in `group`, tagged with `tag`, which search matches too. */
function searchItem(instrument: Instrument, group: string, tag: string): CommandItem {
  return {
    id: instrument.id,
    label: instrument.id,
    description: describe(instrument),
    group,
    keywords: [instrument.base, instrument.quote, marketName(instrument), tag],
    icon: <MarketLogo market={instrument.id} />,
    trailing: <span className={styles.kind}>{tag}</span>,
  };
}

/**
 * The market search: a dialog's content with a search over every instrument, narrowed by type.
 * Render it inside a `Dialog` whose trigger shows the chosen market; `onSelect` receives the
 * picked instrument's id, and the caller closes the dialog. Markets in `delisted` come last, in
 * a group of their own that says only their history remains.
 */
export function MarketSearchContent({
  instruments,
  delisted = [],
  onSelect,
}: {
  instruments: readonly Instrument[];
  delisted?: readonly Instrument[];
  onSelect: (id: InstrumentId) => void;
}) {
  const [kind, setKind] = useState<KindFilter>(ALL);
  const kindsId = useId();

  const items = useMemo<CommandItem[]>(() => {
    const shown = (list: readonly Instrument[]) =>
      list.filter((item) => kind === ALL || item.kind === kind);
    return [
      ...shown(instruments).map((item) => searchItem(item, GROUP[item.kind], item.kind)),
      ...shown(delisted).map((item) => searchItem(item, DELISTED_GROUP, DELISTED_TAG)),
    ];
  }, [instruments, delisted, kind]);

  return (
    <CommandDialog
      title="Market search"
      dialogClassName={styles.dialog}
      className={styles.palette}
      items={items}
      rank={rankMarket}
      label="Search markets"
      placeholder="Symbol or asset name"
      resultsLabel="Markets"
      emptyTitle="No matching markets"
      emptyDescription="Try another symbol, or clear the filters."
      onSelect={(item) => onSelect(item.id)}
      filters={
        <GooeyNav
          label="Market type"
          semantics="radios"
          idPrefix={kindsId}
          items={KINDS}
          value={kind}
          onValueChange={(value) => {
            if (isOneOf(KIND_FILTERS, value)) setKind(value);
          }}
        />
      }
    />
  );
}
