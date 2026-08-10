import type * as React from "react";
import { CircleAlert, DatabaseZap, LoaderCircle, SearchX, TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";

type EmptyStateKind = "loading" | "empty" | "error" | "unavailable" | "insufficient";

const stateConfig = {
  loading: {
    icon: LoaderCircle,
    title: "Loading fixture context",
    description: "Preparing the deterministic market view.",
  },
  empty: {
    icon: SearchX,
    title: "No pairs match these filters",
    description: "Clear a filter or choose a broader market universe.",
  },
  error: {
    icon: CircleAlert,
    title: "The research view could not be prepared",
    description: "The fixture scenario is intentionally demonstrating a recoverable failure.",
  },
  unavailable: {
    icon: DatabaseZap,
    title: "Market context is unavailable",
    description: "No licensed-safe evidence is available for this fixture scenario.",
  },
  insufficient: {
    icon: TriangleAlert,
    title: "Insufficient data",
    description: "Dexera will not infer a driver without enough inspectable evidence.",
  },
} as const;

interface EmptyStateProps {
  kind: EmptyStateKind;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ kind, action, className }: EmptyStateProps) {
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
      <h3 className="mt-3 text-sm font-semibold">{config.title}</h3>
      <p className="mt-1 max-w-md text-xs leading-5 text-muted-foreground">{config.description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export type { EmptyStateKind, EmptyStateProps };
