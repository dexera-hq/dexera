"use client";

import { Filter, Search } from "lucide-react";

import { fxRows, sessionItems } from "@/components/patterns/fx-explorer-data";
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
  return (
    <>
      <Combobox
        items={fxRows.map((row) => row.instrument)}
        value={selectedPair}
        onValueChange={onSelectedPairChange}
      >
        <ComboboxInput
          aria-label="Find a currency pair"
          placeholder="Find a pair…"
          showClear
          className="w-52"
        />
        <ComboboxContent>
          <ComboboxEmpty>No matching pair.</ComboboxEmpty>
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
        <SelectTrigger aria-label="Market session">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>Market session</SelectLabel>
            <SelectItem value="all">All sessions</SelectItem>
            <SelectItem value="europe">Europe</SelectItem>
            <SelectItem value="americas">Americas</SelectItem>
            <SelectItem value="asia">Asia-Pacific</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <Popover>
        <PopoverTrigger render={<Button variant="outline" />}>
          <Filter aria-hidden="true" />
          Filters
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80">
          <PopoverHeader>
            <PopoverTitle>Filter the fixture universe</PopoverTitle>
            <PopoverDescription>
              Search drivers and pair symbols without hiding data quality.
            </PopoverDescription>
          </PopoverHeader>
          <label className="grid gap-1.5 text-xs font-medium">
            Search rows
            <Input
              value={filterText}
              onChange={(event) => {
                onFilterTextChange(event.currentTarget.value);
                onSelectedPairChange(null);
              }}
              placeholder="Pair or credible driver"
            />
          </label>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox defaultChecked /> Include delayed observations
          </label>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Checkbox disabled /> Live provider data (unavailable)
          </label>
        </PopoverContent>
      </Popover>
    </>
  );
}

export { FxExplorerFilters };
