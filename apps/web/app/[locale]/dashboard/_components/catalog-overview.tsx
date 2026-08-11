"use client";

import { Clock3, Gauge } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import { formatInteger } from "@/i18n/format";
import type { InstrumentCatalog } from "../../../../../../contracts/generated/typescript/contracts";

function SummaryCard({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: number;
  tone?: NonNullable<BadgeProps["variant"]>;
}) {
  const locale = useLocale();
  return (
    <article className="rounded-lg border bg-card p-3.5 shadow-xs">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-3 flex items-center justify-between gap-3">
        <strong className="numeric text-2xl leading-none font-semibold">
          {formatInteger(locale, value)}
        </strong>
        <Badge variant={tone} aria-hidden="true">
          <span className="size-1.5 rounded-full bg-current" />
        </Badge>
      </div>
    </article>
  );
}

export function CatalogOverview({ catalog }: { catalog: InstrumentCatalog }) {
  const t = useTranslations("dashboard");
  const supported = catalog.instruments.filter(
    ({ availability }) => availability.state === "enabled",
  ).length;
  const unavailable = catalog.instruments.filter(
    ({ availability }) => availability.state === "unavailable",
  ).length;
  const excluded = catalog.instruments.filter(
    ({ availability }) => availability.state === "intentionally_excluded",
  ).length;

  return (
    <>
      <section className="surface-grid overflow-hidden rounded-xl border bg-card p-4 shadow-xs md:p-5">
        <Badge variant="accent">
          <Gauge aria-hidden="true" />
          {t("eyebrow")}
        </Badge>
        <h1 className="mt-3 text-2xl font-semibold tracking-[-0.035em] md:text-3xl">
          {t("title")}
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">
          {t("description")}
        </p>
      </section>

      <section
        className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4"
        aria-label={t("summary.label")}
      >
        <SummaryCard label={t("summary.supported")} value={supported} tone="positive" />
        <SummaryCard label={t("summary.unavailable")} value={unavailable} tone="negative" />
        <SummaryCard label={t("summary.excluded")} value={excluded} tone="warning" />
        <SummaryCard label={t("summary.total")} value={catalog.instruments.length} />
      </section>

      <section
        className="mt-3 rounded-xl border bg-card p-4 shadow-xs"
        aria-labelledby="policy-title"
      >
        <div className="flex items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-full bg-info text-info-foreground">
            <Clock3 aria-hidden="true" className="size-4" />
          </div>
          <div>
            <h2 id="policy-title" className="text-sm font-semibold">
              {t("policy.title")}
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("policy.description")}
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
