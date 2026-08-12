"use client";

import { CircleAlert, DatabaseZap, LoaderCircle, RefreshCw, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

type BatchQualityPanelState = "loading" | "api-unavailable" | "malformed";

function BatchQualityStatePanel({
  kind,
  retrying = false,
  onRetry,
}: {
  kind: BatchQualityPanelState;
  retrying?: boolean;
  onRetry?: () => void;
}) {
  const t = useTranslations("dashboard.batchQuality.states");
  const config = {
    loading: { icon: LoaderCircle, title: "loadingTitle", description: "loadingDescription" },
    "api-unavailable": {
      icon: DatabaseZap,
      title: "unavailableTitle",
      description: "unavailableDescription",
    },
    malformed: {
      icon: CircleAlert,
      title: "malformedTitle",
      description: "malformedDescription",
    },
  } as const satisfies Record<
    BatchQualityPanelState,
    { icon: LucideIcon; title: string; description: string }
  >;
  const state = config[kind];
  const Icon = state.icon;

  return (
    <section
      className="mt-3 flex min-h-40 flex-col items-center justify-center rounded-xl border bg-card px-6 py-8 text-center shadow-xs"
      role={kind === "loading" ? "status" : "alert"}
      aria-live={kind === "loading" ? "polite" : "assertive"}
      aria-busy={retrying || undefined}
      data-quality-state={kind}
    >
      <div className="grid size-9 place-items-center rounded-full border bg-muted text-muted-foreground">
        <Icon
          aria-hidden="true"
          className={kind === "loading" || retrying ? "size-4 animate-spin" : "size-4"}
        />
      </div>
      <h2 className="mt-3 text-sm font-semibold">{t(state.title)}</h2>
      <p className="mt-1 max-w-lg text-xs leading-5 text-muted-foreground">
        {t(state.description)}
      </p>
      {onRetry ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          aria-disabled={retrying}
          onClick={() => {
            if (!retrying) {
              onRetry();
            }
          }}
        >
          <RefreshCw aria-hidden="true" className={retrying ? "animate-spin" : undefined} />
          {retrying ? t("retrying") : t("retry")}
        </Button>
      ) : null}
    </section>
  );
}

export { BatchQualityStatePanel };
export type { BatchQualityPanelState };
