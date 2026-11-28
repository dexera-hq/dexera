"use client";

import type { Instrument, InstrumentId } from "@dexera/api-client";
import { useEffect, useState } from "react";
import { Dialog, DialogTrigger } from "@/components/arc/dialog/dialog";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { MarketSearchContent } from "@/components/market-search/market-search";
import { type MarketCatalog, marketName } from "@/lib/market-format";
import { isShortcut, SEARCH_KEY, useShortcut } from "@/lib/shortcut";
import styles from "./instrument-picker.module.css";
import selector from "./selector.module.css";

type Props = {
  /** Its delisted markets are offered for their history. */
  catalog: MarketCatalog;
  instrument: Instrument;
  onInstrumentChange: (id: InstrumentId) => void;
};

const OPEN_MODAL = '[aria-modal="true"]:not([data-state="closed"])';

/**
 * The market selector: a button showing the market on screen that opens the market search.
 * Cmd or Ctrl plus K opens it from anywhere but an open modal.
 */
export function InstrumentPicker({ catalog, instrument, onInstrumentChange }: Props) {
  const [open, setOpen] = useState(false);
  const shortcut = useShortcut(SEARCH_KEY);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isShortcut(event, SEARCH_KEY)) return;
      // An open modal keeps the keyboard; a search inside it takes the shortcut itself. Popovers
      // (dialogs too, but not modal) and a modal on its way out let the search open.
      if (document.querySelector(OPEN_MODAL)) return;
      event.preventDefault();
      setOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* The trigger takes focus back when the dialog closes. */}
      <DialogTrigger asChild>
        <button
          type="button"
          className={selector.selector}
          aria-label={`Market: ${marketName(instrument)}. Change market`}
          aria-keyshortcuts="Meta+K Control+K"
        >
          <MarketLogo base={instrument.base} size={20} />
          <span className={selector.label}>{marketName(instrument)}</span>
          {/* The shortcut is announced through aria-keyshortcuts; the hint is for the eye. */}
          <kbd className={styles.shortcut} aria-hidden="true">
            {shortcut}
          </kbd>
        </button>
      </DialogTrigger>
      <MarketSearchContent
        instruments={catalog.instruments}
        delisted={catalog.delisted}
        onSelect={(id) => {
          onInstrumentChange(id);
          setOpen(false);
        }}
      />
    </Dialog>
  );
}
