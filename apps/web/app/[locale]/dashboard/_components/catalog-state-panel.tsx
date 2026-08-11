"use client";

import { CircleAlert, DatabaseZap, LoaderCircle, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";

type CatalogPanelKind = "loading" | "api-unavailable" | "contract-invalid";

export function CatalogStatePanel({
  kind,
  retrying = false,
  onRetry,
}: {
  kind: CatalogPanelKind;
  retrying?: boolean;
  onRetry?: () => void;
}) {
  const t = useTranslations("dashboard.states");
  const config = {
    loading: { icon: LoaderCircle, title: "loadingTitle", description: "loadingDescription" },
    "api-unavailable": {
      icon: DatabaseZap,
      title: "unavailableTitle",
      description: "unavailableDescription",
    },
    "contract-invalid": {
      icon: CircleAlert,
      title: "invalidTitle",
      description: "invalidDescription",
    },
  } as const;
  const state = config[kind];
  const Icon = state.icon;
  return (
    <section
      className="flex min-h-72 flex-col items-center justify-center rounded-xl border bg-card px-6 py-12 text-center shadow-xs"
      role={kind === "loading" ? "status" : "alert"}
      aria-live={kind === "loading" ? "polite" : "assertive"}
      aria-busy={retrying || undefined}
      data-state={kind}
    >
      <div className="grid size-10 place-items-center rounded-full border bg-muted text-muted-foreground">
        <Icon
          aria-hidden="true"
          className={kind === "loading" || retrying ? "size-4 animate-spin" : "size-4"}
        />
      </div>
      <h1 className="mt-3 text-base font-semibold">{t(state.title)}</h1>
      <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">
        {t(state.description)}
      </p>
      {onRetry ? (
        <Button
          variant="outline"
          className="mt-4"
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
