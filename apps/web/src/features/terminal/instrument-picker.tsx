"use client";

import type { Instrument, InstrumentKind } from "@dexera/api-client";
import { useEffect, useId, useMemo, useState } from "react";
import { type CommandItem, CommandPalette } from "@/components/arc/command-palette/command-palette";
import { Dialog, DialogContent, DialogTrigger } from "@/components/arc/dialog/dialog";
import { GooeyNav } from "@/components/rare/gooey-nav/gooey-nav";
import { marketName } from "./format";
import styles from "./instrument-picker.module.css";
import { MarketLogo } from "./market-logo";

const ALL = "all";
type KindFilter = InstrumentKind | typeof ALL;

/** Each kind's name as a filter and a results group, in filter order. */
const GROUP: Record<InstrumentKind, string> = { perpetual: "Perpetuals", spot: "Spot" };

/** The type filter: All, then every kind. */
const KINDS: readonly { id: KindFilter; label: string }[] = [
  { id: ALL, label: "All" },
  ...(Object.keys(GROUP) as InstrumentKind[]).map((id) => ({ id, label: GROUP[id] })),
];

const isKindFilter = (value: string): value is KindFilter =>
  KINDS.some((kind) => kind.id === value);

/** What the row says the instrument is, such as "Bitcoin perpetual" or "Bitcoin / USDC". */
function describe(instrument: Instrument): string {
  return instrument.kind === "perpetual"
    ? `${instrument.name} perpetual`
    : `${instrument.name} / ${instrument.quote}`;
}

type Props = {
  instruments: readonly Instrument[];
  instrument: Instrument;
  onInstrumentChange: (id: string) => void;
};

/**
 * The market selector: a button showing the market on screen that opens a search over every
 * instrument, narrowed by type. Cmd or Ctrl plus K opens it from anywhere.
 */
export function InstrumentPicker({ instruments, instrument, onInstrumentChange }: Props) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<KindFilter>(ALL);
  const kindsId = useId();
  // Rendered as ⌘ on the server and corrected after hydration, so the markup matches.
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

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
    <Dialog open={open} onOpenChange={setOpen}>
      {/* The trigger takes focus back when the dialog closes. */}
      <DialogTrigger asChild>
        <button
          type="button"
          className={styles.trigger}
          aria-label={`Market: ${marketName(instrument)}. Change market`}
          aria-keyshortcuts="Meta+K Control+K"
        >
          <MarketLogo base={instrument.base} size={20} />
          <span className={styles.triggerLabel}>{marketName(instrument)}</span>
          {/* The shortcut is announced through aria-keyshortcuts; the hint is for the eye. */}
          <kbd className={styles.shortcut} aria-hidden="true">
            {mac ? "⌘ K" : "Ctrl K"}
          </kbd>
        </button>
      </DialogTrigger>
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
          onSelect={(item) => {
            onInstrumentChange(item.id);
            setOpen(false);
          }}
          filters={
            <GooeyNav
              label="Market type"
              semantics="radios"
              idPrefix={kindsId}
              items={KINDS}
              value={kind}
              onValueChange={(value) => {
                if (isKindFilter(value)) setKind(value);
              }}
            />
          }
        />
      </DialogContent>
    </Dialog>
  );
}
