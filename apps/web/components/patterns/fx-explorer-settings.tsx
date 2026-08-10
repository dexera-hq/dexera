"use client";

import { useTranslations } from "next-intl";

import type { DataGridDensity, DataGridScenario } from "@/components/patterns/data-grid-types";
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
  const t = useTranslations("ui.settings");
  const scenarios = useTranslations("ui.scenarios");
  const scenarioOptions: { value: DataGridScenario; label: string }[] = [
    { value: "ready", label: scenarios("ready") },
    { value: "loading", label: scenarios("loading") },
    { value: "empty", label: scenarios("empty") },
    { value: "error", label: scenarios("error") },
    { value: "stale", label: scenarios("stale") },
    { value: "partial", label: scenarios("partial") },
    { value: "unavailable", label: scenarios("unavailable") },
    { value: "insufficient", label: scenarios("insufficient") },
  ];
  const scenarioItems = Object.fromEntries(
    scenarioOptions.map((option) => [option.value, option.label]),
  ) as Record<DataGridScenario, string>;
  return (
    <>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        {t("compact")}
        <Switch
          checked={density === "compact"}
          onCheckedChange={(checked) => {
            onDensityChange(checked ? "compact" : "comfortable");
          }}
          size="sm"
        />
      </label>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        {t("autoRefresh")}
        <Switch checked={autoRefresh} onCheckedChange={onAutoRefreshChange} size="sm" />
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
        <SelectTrigger aria-label={t("scenario")} className="min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="end">
          <SelectGroup>
            <SelectLabel>{t("scenario")}</SelectLabel>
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
