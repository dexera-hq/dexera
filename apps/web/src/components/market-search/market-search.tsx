"use client";

import {
  type Instrument,
  type InstrumentId,
  type InstrumentKind,
  isOneOf,
} from "@dexera/api-client";
import { useId, useMemo, useState } from "react";
import { type CommandItem, CommandPalette } from "@/components/arc/command-palette/command-palette";
import { DialogContent } from "@/components/arc/dialog/dialog";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { GooeyNav } from "@/components/rare/gooey-nav/gooey-nav";
import { marketName } from "@/lib/market-format";
import { keysOf } from "@/lib/records";
import styles from "./market-search.module.css";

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

/**
 * The market search: a dialog's content with a search over every instrument, narrowed by type.
 * Render it inside a `Dialog` whose trigger shows the chosen market; `onSelect` receives the
 * picked instrument's id, and the caller closes the dialog.
 */
export function MarketSearchContent({
  instruments,
  onSelect,
}: {
  instruments: readonly Instrument[];
  onSelect: (id: InstrumentId) => void;
}) {
  const [kind, setKind] = useState<KindFilter>(ALL);
  const kindsId = useId();

  const items = useMemo<CommandItem[]>(
    () =>
      instruments
        .filter((item) => kind === ALL || item.kind === kind)
        .map((item) => ({
          id: item.id,
          label: item.id,
          description: describe(item),
          group: GROUP[item.kind],
          keywords: [item.base, item.name, item.quote, item.kind, marketName(item)],
          icon: <MarketLogo base={item.base} />,
          trailing: <span className={styles.kind}>{item.kind}</span>,
        })),
    [instruments, kind],
  );

  return (
    <DialogContent title="Market search" className={styles.dialog} flush>
      <CommandPalette
        className={styles.palette}
        items={items}
        label="Search markets"
        placeholder="Symbol or asset name"
        resultsLabel="Markets"
        emptyTitle="No matching markets"
        emptyDescription="Try another symbol, or clear the filters."
        autoFocus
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
    </DialogContent>
  );
}
