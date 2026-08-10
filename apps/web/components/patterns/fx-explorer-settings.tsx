"use client";

import type { DataGridDensity, DataGridScenario } from "@/components/patterns/data-grid-types";
import { scenarioItems, scenarioOptions } from "@/components/patterns/fx-explorer-data";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

interface FxExplorerSettingsProps {
  density: DataGridDensity;
  autoRefresh: boolean;
  scenario: DataGridScenario;
  onDensityChange: (density: DataGridDensity) => void;
  onAutoRefreshChange: (enabled: boolean) => void;
  onScenarioChange: (scenario: DataGridScenario) => void;
}

function FxExplorerSettings({
  density,
  autoRefresh,
  scenario,
  onDensityChange,
  onAutoRefreshChange,
  onScenarioChange,
}: FxExplorerSettingsProps) {
  return (
    <>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Compact
        <Switch
          aria-label="Use comfortable table density"
          checked={density === "comfortable"}
          onCheckedChange={(checked) => {
            onDensityChange(checked ? "comfortable" : "compact");
          }}
          size="sm"
        />
      </label>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Auto-refresh
        <Switch
          aria-label="Auto-refresh fixture data"
          checked={autoRefresh}
          onCheckedChange={onAutoRefreshChange}
          size="sm"
        />
      </label>
      <Select
        value={scenario}
        items={scenarioItems}
        onValueChange={(value) => {
          if (value) {
            onScenarioChange(value);
          }
        }}
      >
        <SelectTrigger aria-label="Fixture scenario" className="min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="end">
          <SelectGroup>
            <SelectLabel>Fixture scenario</SelectLabel>
            {scenarioOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </>
  );
}

export { FxExplorerSettings };
