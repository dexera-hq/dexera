"use client";

import type { HugeiconsIconProps } from "@hugeicons/react";
import { ToggleGroup, ToggleGroupItem } from "@/components/arc/toggle-group/toggle-group";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";

/** One choice of an icon toggle: its value, the name its tooltip and screen readers give, and its icon. */
export type IconOption<Value extends string> = {
  value: Value;
  label: string;
  icon: HugeiconsIconProps["icon"];
};

/**
 * A few views of one thing as icons in Arc's toggle group, one always picked, each named by a
 * tooltip. The news rows, the calendar's table or month and a release's chart or table use it.
 */
export function IconToggle<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  /** The group's accessible name, such as "Calendar view". */
  label: string;
  options: readonly IconOption<Value>[];
  value: Value;
  onChange: (next: Value) => void;
  className?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      size="sm"
      label={label}
      className={className}
      value={value}
      onValueChange={(next) => {
        const option = options.find((item) => item.value === next);
        if (option) onChange(option.value);
      }}
    >
      {options.map((option) => (
        <Tooltip key={option.value} content={option.label} appearance="compact">
          {/* The tooltip names it, so the native title stays empty rather than show twice. */}
          <ToggleGroupItem value={option.value} label={option.label} title="">
            <Icon icon={option.icon} size={14} />
          </ToggleGroupItem>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}
