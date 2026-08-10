import { BarChart3, Clock3, Database, ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { StatusBadge, type Status } from "@/components/patterns/status-badge";
import { LocalizedDateTime } from "@/components/patterns/localized-date-time";
import { formatDecimal, formatPercent, isNegativeDecimal } from "@/i18n/format";

interface DetailPanelProps {
  instrument: string;
  price: string;
  changePercent: string;
  driver: string;
  uncertainty: string;
  evidenceCount: number;
  confidence: "low" | "medium" | "high";
  freshness: Status;
  observedAt: string;
  sourceId: string;
}

export function DetailPanel(props: DetailPanelProps) {
  const locale = useLocale();
  const t = useTranslations("ui.detail");
  const confidence = useTranslations("ui.confidence");
  const negative = isNegativeDecimal(props.changePercent);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-pattern="detail-panel">
      <div className="border-b p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {t("fallbackTitle")}
          </span>
          <StatusBadge status={props.freshness} />
        </div>
        <div className="mt-4 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">{props.instrument}</h2>
            <p className="numeric mt-1 text-sm text-muted-foreground">
              {formatDecimal(locale, props.price)}
            </p>
          </div>
          <Badge variant={negative ? "negative" : "positive"}>
            {formatPercent(locale, props.changePercent)}
          </Badge>
        </div>
      </div>

      <div className="space-y-5 p-4">
        <section aria-labelledby="driver-heading">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <BarChart3 aria-hidden="true" className="size-3.5" />
            <h3 id="driver-heading" className="font-medium uppercase tracking-wide">
              {t("credibleDriver")}
            </h3>
          </div>
          <p className="mt-2 text-sm leading-6">{props.driver}</p>
          <p className="mt-2 rounded-md bg-warning px-2.5 py-2 text-xs leading-5 text-warning-foreground">
            {t("uncertainty", { text: props.uncertainty })}
          </p>
        </section>

        <section className="grid grid-cols-2 gap-2" aria-label={t("summary")}>
          <div className="rounded-md border p-2.5">
            <ShieldCheck aria-hidden="true" className="size-4 text-positive-foreground" />
            <p className="mt-2 text-xs text-muted-foreground">{t("confidence")}</p>
            <p className="mt-0.5 text-sm font-semibold">{confidence(props.confidence)}</p>
          </div>
          <div className="rounded-md border p-2.5">
            <Database aria-hidden="true" className="size-4 text-info-foreground" />
            <p className="mt-2 text-xs text-muted-foreground">{t("evidence")}</p>
            <p className="mt-0.5 text-sm font-semibold">
              {t("references", { count: props.evidenceCount })}
            </p>
          </div>
        </section>

        <section className="rounded-md border bg-muted/40 p-3 text-xs" aria-label={t("provenance")}>
          <div className="flex gap-2">
            <Clock3 aria-hidden="true" className="mt-0.5 size-3.5 text-muted-foreground" />
            <div>
              <p className="font-medium">{t("observed")}</p>
              <LocalizedDateTime
                locale={locale}
                value={props.observedAt}
                className="mt-0.5 block text-muted-foreground"
              />
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Database aria-hidden="true" className="mt-0.5 size-3.5 text-muted-foreground" />
            <div className="min-w-0">
              <p className="font-medium">{t("source")}</p>
              <p className="numeric mt-0.5 break-all text-muted-foreground">{props.sourceId}</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

export type { DetailPanelProps };
