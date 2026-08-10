import type * as React from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

interface DashboardToolbarProps extends React.ComponentProps<"div"> {
  primary: React.ReactNode;
  secondary?: React.ReactNode;
}

export function DashboardToolbar({
  primary,
  secondary,
  className,
  ...props
}: DashboardToolbarProps) {
  const t = useTranslations("ui.explorer");
  return (
    <div
      role="toolbar"
      aria-label={t("controls")}
      className={cn(
        "flex flex-col gap-2 border-b bg-card px-3 py-2.5 lg:flex-row lg:items-center lg:justify-between",
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">{primary}</div>
      {secondary ? <div className="flex flex-wrap items-center gap-2">{secondary}</div> : null}
    </div>
  );
}

export type { DashboardToolbarProps };
