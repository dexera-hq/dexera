"use client";

import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/arc/popover/popover";
import { Icon } from "@/components/icon/icon";
import { formatChange, formatPrice } from "@/lib/market-format";
import { useStoreValue, type ValueStore } from "@/lib/value-store";
import styles from "./chart.module.css";
import type { LegendState } from "./engine";
import type { IndicatorDefinition } from "./indicators/indicator";
import { closedUp } from "./math";
import { defaultOptions } from "./options";
import { OptionsForm } from "./options-form";
import type { ChartRegistry } from "./registry";
import { type ChartItemChange, type IndicatorConfig, PRICE_PANE } from "./types";
import { visibilityAction, visibilityIcon } from "./visibility";

/** The legend changes with every pointer move; only the legend reads it, so only it re-renders. */
export type LegendStore = ValueStore<LegendState>;

/** What the legend's controls do to the indicators, by id. */
export type IndicatorActions = {
  change: (id: string, change: ChartItemChange) => void;
  remove: (id: string) => void;
};

/**
 * The values under the crosshair, or the newest when it is off the chart: the bar's prices on the
 * price pane, and each indicator's values in the pane it is drawn in. An indicator's name opens
 * its settings; `onLeave` takes focus when they go with an indicator removed elsewhere (another
 * tab).
 */
export function Legend({
  store,
  precision,
  registry,
  configs,
  actions,
  pane,
  onLeave,
}: {
  store: LegendStore;
  precision: number;
  registry: ChartRegistry;
  configs: readonly IndicatorConfig[];
  actions: IndicatorActions;
  /** The price pane (the bar, overlays and strips) or one indicator's own pane, by its id. */
  pane: typeof PRICE_PANE | (string & {});
  onLeave: () => void;
}) {
  const state = useStoreValue(store);
  // The indicator whose settings are open.
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (open === null || configs.some((config) => config.id === open)) return;
    setOpen(null);
    onLeave();
  }, [open, configs, onLeave]);
  if (!state) return null;
  const rows = state.indicators.filter((row) =>
    pane === PRICE_PANE ? row.placement !== "pane" : row.id === pane,
  );
  const { bar, previousClose } = state;
  const change = previousClose ? bar.close / previousClose - 1 : bar.close / bar.open - 1;
  const tone = closedUp(bar) ? styles.up : styles.down;
  return (
    <div className={styles.legend}>
      {pane === PRICE_PANE && (
        <p className={styles.legendRow}>
          {(["open", "high", "low", "close"] as const).map((key) => (
            <span key={key} className={styles.legendItem}>
              <span className={styles.legendKey}>{key[0]?.toUpperCase()}</span>
              <span className={tone}>{formatPrice(bar[key], precision)}</span>
            </span>
          ))}
          <span className={tone}>{formatChange(change)}</span>
        </p>
      )}
      {rows.map((row) => {
        const config = configs.find((item) => item.id === row.id);
        const definition = config && registry.indicators.get(config.type);
        if (!config || !definition) return null;
        const settingsLabel = `${row.label} settings`;
        const toggle = () => actions.change(config.id, { hidden: !row.hidden });
        const remove = () => actions.remove(config.id);
        return (
          <div
            key={row.id}
            className={`${styles.legendRow} ${styles.indicatorRow}`}
            data-hidden={row.hidden || undefined}
          >
            <Popover
              open={open === config.id}
              onOpenChange={(next) => setOpen(next ? config.id : null)}
            >
              <PopoverTrigger asChild>
                <button type="button" className={styles.legendName} aria-label={settingsLabel}>
                  {row.label}
                </button>
              </PopoverTrigger>
              <PopoverContent className={styles.settings} aria-label={settingsLabel}>
                <IndicatorSettings
                  definition={definition}
                  config={config}
                  onChange={(next) => actions.change(config.id, next)}
                >
                  <Button type="button" size="sm" variant="ghost" onClick={toggle}>
                    {visibilityAction(row.hidden)}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={remove}>
                    Remove
                  </Button>
                </IndicatorSettings>
              </PopoverContent>
            </Popover>
            {row.values.map((value) => (
              <span key={value.label} style={{ color: value.color }}>
                {value.value}
              </span>
            ))}
            <button
              type="button"
              className={styles.legendAction}
              aria-label={`${visibilityAction(row.hidden)} ${row.label}`}
              onClick={toggle}
            >
              <Icon icon={visibilityIcon(row.hidden)} size={12} />
            </button>
            <button
              type="button"
              className={styles.legendAction}
              aria-label={`Remove ${row.label}`}
              onClick={remove}
            >
              <Icon icon={Cancel01Icon} size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** An indicator's options, with a reset to its defaults before `children` actions. */
function IndicatorSettings({
  definition,
  config,
  onChange,
  children,
}: {
  definition: IndicatorDefinition;
  config: IndicatorConfig;
  onChange: (change: ChartItemChange) => void;
  children: ReactNode;
}) {
  return (
    <OptionsForm
      title={definition.name}
      schema={definition.options}
      values={config.options}
      onChange={(options) => onChange({ options })}
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => onChange({ options: defaultOptions(definition.options) })}
      >
        Reset
      </Button>
      {children}
    </OptionsForm>
  );
}
