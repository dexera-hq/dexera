"use client";

import { BarChart3, Gauge, Info, RefreshCw, Save, ShieldCheck, TrendingUp } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";

import { fxRows } from "@/components/patterns/fx-explorer-data";
import { MetricCard } from "@/components/patterns/metric-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { formatInteger, formatPercent } from "@/i18n/format";

const freshCount = fxRows.filter((row) => row.freshness === "fresh").length;
const delayedCount = fxRows.filter((row) => row.freshness === "delayed").length;

function MarketOverview({ onPreviewError }: { onPreviewError: () => void }) {
  const reduceMotion = useReducedMotion();
  const { toast } = useToast();
  const locale = useLocale();
  const t = useTranslations("ui.overview");
  const common = useTranslations("common");

  return (
    <>
      <motion.section
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0.01 : 0.2 }}
        className="surface-grid overflow-hidden rounded-xl border bg-card"
      >
        <div className="flex flex-col gap-4 p-4 md:flex-row md:items-end md:justify-between md:p-5">
          <div>
            <div className="flex items-center gap-2">
              <Badge variant="accent">
                <Gauge aria-hidden="true" />
                {t("designSystem")}
              </Badge>
            </div>
            <h1 className="mt-3 text-2xl font-semibold tracking-[-0.035em] md:text-3xl">
              {t("title")}
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">
              {t("description")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Dialog>
              <DialogTrigger render={<Button variant="outline" />}>
                <Info aria-hidden="true" />
                {t("methodology")}
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
                <DialogHeader>
                  <DialogTitle>{t("methodologyTitle")}</DialogTitle>
                  <DialogDescription>{t("methodologyDescription")}</DialogDescription>
                </DialogHeader>
                <div className="grid gap-2 text-xs leading-5">
                  <div className="rounded-md border p-3">
                    <strong>{t("evidenceTitle")}</strong>
                    <p className="mt-1 text-muted-foreground">{t("evidenceDescription")}</p>
                  </div>
                  <div className="rounded-md border p-3">
                    <strong>{t("freshnessTitle")}</strong>
                    <p className="mt-1 text-muted-foreground">{t("freshnessDescription")}</p>
                  </div>
                </div>
                <DialogFooter showCloseButton closeLabel={common("close")}>
                  <Button variant="destructive" onClick={onPreviewError}>
                    {t("showError")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Button
              onClick={() =>
                toast({
                  title: t("savedTitle"),
                  description: t("savedDescription"),
                  tone: "success",
                })
              }
            >
              <Save aria-hidden="true" />
              {t("save")}
            </Button>
          </div>
        </div>
      </motion.section>

      <section className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4" aria-label={t("metrics")}>
        <MetricCard
          label={t("pairsAdvancing")}
          value={`${formatInteger(locale, 9)} / ${formatInteger(locale, 16)}`}
          detail={t("breadth", { percent: formatPercent(locale, "56") })}
          trend="up"
          tone="positive"
          icon={<TrendingUp className="size-4" />}
          index={0}
        />
        <MetricCard
          label={t("largestMove")}
          value="USD/JPY"
          detail={formatPercent(locale, "-0.71")}
          trend="down"
          tone="warning"
          icon={<BarChart3 className="size-4" />}
          index={1}
        />
        <MetricCard
          label={t("freshCoverage")}
          value={`${formatInteger(locale, freshCount)} / ${formatInteger(locale, fxRows.length)}`}
          detail={t("delayed", { count: delayedCount })}
          trend="flat"
          icon={<RefreshCw className="size-4" />}
          index={2}
        />
        <MetricCard
          label={t("evidenceRefs")}
          value={formatInteger(locale, 53)}
          detail={t("unavailable", { count: 4 })}
          trend="up"
          tone="positive"
          icon={<ShieldCheck className="size-4" />}
          index={3}
        />
      </section>
    </>
  );
}

export { MarketOverview };
