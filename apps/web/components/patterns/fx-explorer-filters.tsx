"use client";

import { Filter, Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { fxRows } from "@/components/patterns/fx-explorer-data";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface FxExplorerFiltersProps {
  filterText: string;
  selectedPair: string | null;
  onFilterTextChange: (value: string) => void;
  onSelectedPairChange: (value: string | null) => void;
}

function FxExplorerFilters({
  filterText,
  selectedPair,
  onFilterTextChange,
  onSelectedPairChange,
}: FxExplorerFiltersProps) {
  const t = useTranslations("ui.filters");
  const common = useTranslations("common");
  const sessionItems = {
    all: t("allSessions"),
    europe: t("europe"),
    americas: t("americas"),
    asia: t("asiaPacific"),
  };
  return (
    <>
      <Combobox
        items={fxRows.map((row) => row.instrument)}
        value={selectedPair}
        onValueChange={onSelectedPairChange}
      >
        <ComboboxInput
          aria-label={t("findPair")}
          placeholder={t("findPairPlaceholder")}
          clearLabel={common("clearSelection")}
          suggestionsLabel={common("openSuggestions")}
          showClear
          className="w-52"
        />
        <ComboboxContent>
          <ComboboxEmpty>{t("noMatch")}</ComboboxEmpty>
          <ComboboxList>
            {fxRows.map((row) => (
              <ComboboxItem key={row.instrument} value={row.instrument}>
                <Search aria-hidden="true" />
                {row.instrument}
              </ComboboxItem>
            ))}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <Select defaultValue="all" items={sessionItems}>
        <SelectTrigger aria-label={t("marketSession")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>{t("marketSession")}</SelectLabel>
            <SelectItem value="all">{t("allSessions")}</SelectItem>
            <SelectItem value="europe">{t("europe")}</SelectItem>
            <SelectItem value="americas">{t("americas")}</SelectItem>
            <SelectItem value="asia">{t("asiaPacific")}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <Popover>
        <PopoverTrigger render={<Button variant="outline" />}>
          <Filter aria-hidden="true" />
          {t("filters")}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80">
          <PopoverHeader>
            <PopoverTitle>{t("title")}</PopoverTitle>
            <PopoverDescription>{t("description")}</PopoverDescription>
          </PopoverHeader>
          <label className="grid gap-1.5 text-xs font-medium">
            {t("searchRows")}
            <Input
              value={filterText}
              onChange={(event) => {
                onFilterTextChange(event.currentTarget.value);
                onSelectedPairChange(null);
              }}
              placeholder={t("searchPlaceholder")}
            />
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox defaultChecked /> {t("includeDelayed")}
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox disabled /> {t("liveUnavailable")}
          </label>
        </PopoverContent>
      </Popover>
    </>
  );
}

export { FxExplorerFilters };
