"use client";

import { useMemo } from "react";
import type { CommandItem } from "@/components/arc/command-palette/command-palette";
import { CommandDialog } from "@/components/command-dialog/command-dialog";
import { Icon } from "@/components/icon/icon";
import styles from "./chart.module.css";
import type { ChartRegistry } from "./registry";

/**
 * The indicator picker: a dialog's content with a search over every indicator in the registry,
 * grouped by category, so the list stays usable however many there are. Render it inside a
 * `Dialog`; `onSelect` receives the picked indicator's type and the caller closes the dialog.
 */
export function IndicatorPickerContent({
  registry,
  onSelect,
}: {
  registry: ChartRegistry;
  onSelect: (type: string) => void;
}) {
  const items = useMemo<CommandItem[]>(
    () =>
      [...registry.indicators.values()].map((definition) => ({
        id: definition.type,
        label: definition.name,
        description: definition.description,
        group: definition.category,
        icon: <Icon icon={definition.icon} />,
        keywords: definition.keywords,
      })),
    [registry],
  );
  return (
    <CommandDialog
      title="Indicators"
      className={styles.picker}
      items={items}
      label="Search indicators"
      placeholder="Name or abbreviation, such as RSI"
      resultsLabel="Indicators"
      emptyTitle="No matching indicators"
      emptyDescription="Try another name or abbreviation."
      onSelect={(item) => onSelect(item.id)}
    />
  );
}
