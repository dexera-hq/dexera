import type * as React from "react";
import { CircleAlert, DatabaseZap, LoaderCircle, SearchX, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

type EmptyStateKind = "loading" | "empty" | "error" | "unavailable" | "insufficient";

const stateConfig = {
  loading: {
    icon: LoaderCircle,
    title: "loadingTitle",
    description: "loadingDescription",
  },
  empty: {
    icon: SearchX,
    title: "emptyTitle",
    description: "emptyDescription",
  },
  error: {
    icon: CircleAlert,
    title: "errorTitle",
    description: "errorDescription",
  },
  unavailable: {
    icon: DatabaseZap,
    title: "unavailableTitle",
    description: "unavailableDescription",
  },
  insufficient: {
    icon: TriangleAlert,
    title: "insufficientTitle",
    description: "insufficientDescription",
  },
} as const;

interface EmptyStateProps {
  kind: EmptyStateKind;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ kind, action, className }: EmptyStateProps) {
  const t = useTranslations("ui.states");
  const config = stateConfig[kind];
  const Icon = config.icon;
  return (
    <div
      className={cn(
        "flex min-h-64 flex-col items-center justify-center px-6 py-12 text-center",
        className,
      )}
      data-state={kind}
      role={kind === "error" ? "alert" : "status"}
      aria-live={kind === "loading" ? "polite" : undefined}
    >
      <div className="grid size-10 place-items-center rounded-full border bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className={cn("size-4", kind === "loading" && "animate-spin")} />
      </div>
      <h3 className="mt-3 text-sm font-semibold">{t(config.title)}</h3>
      <p className="mt-1 max-w-md text-xs leading-5 text-muted-foreground">
        {t(config.description)}
      </p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export type { EmptyStateKind, EmptyStateProps };
