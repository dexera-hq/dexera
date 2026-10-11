"use client";

import type { Instrument, InstrumentId } from "@dexera/api-client";
import { useEffect, useState } from "react";
import { Dialog, DialogTrigger } from "@/components/arc/dialog/dialog";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { MarketSearchContent } from "@/components/market-search/market-search";
import { marketName } from "@/lib/market-format";
import styles from "./instrument-picker.module.css";

type Props = {
  instruments: readonly Instrument[];
  instrument: Instrument;
  onInstrumentChange: (id: InstrumentId) => void;
};

/**
 * The market selector: a button showing the market on screen that opens the market search.
 * Cmd or Ctrl plus K opens it from anywhere.
 */
export function InstrumentPicker({ instruments, instrument, onInstrumentChange }: Props) {
  const [open, setOpen] = useState(false);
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
      <MarketSearchContent
        instruments={instruments}
        onSelect={(id) => {
          onInstrumentChange(id);
          setOpen(false);
        }}
      />
    </Dialog>
  );
}
