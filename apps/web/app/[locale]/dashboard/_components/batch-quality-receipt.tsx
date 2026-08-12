"use client";

import {
  Ban,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  MinusCircle,
  ShieldAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { getQualityStatus, type QualityStatus } from "./batch-quality-status";
import { LocalizedDateTime } from "@/components/patterns/localized-date-time";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { formatInteger } from "@/i18n/format";
import type { ProviderBatchValidationReceipt } from "../../../../../../contracts/generated/typescript/contracts";

interface BadgeConfig {
  icon: LucideIcon;
  variant: NonNullable<BadgeProps["variant"]>;
}

const STATUS_CONFIG = {
  complete: { icon: CheckCircle2, variant: "positive" },
  rejected: { icon: ShieldAlert, variant: "negative" },
  unavailable: { icon: Ban, variant: "negative" },
  marketClosed: { icon: MinusCircle, variant: "neutral" },
  empty: { icon: CircleAlert, variant: "negative" },
  stale: { icon: TriangleAlert, variant: "warning" },
  partial: { icon: CircleDashed, variant: "warning" },
} as const satisfies Record<QualityStatus, BadgeConfig>;

function StateBadge({
  icon: Icon,
  label,
  variant,
  value,
}: BadgeConfig & { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[0.6875rem] font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1">
        <Badge variant={variant}>
          <Icon aria-hidden="true" />
          {value}
        </Badge>
      </dd>
    </div>
  );
}

function BatchQualityReceipt({ receipt }: { receipt: ProviderBatchValidationReceipt }) {
  const locale = useLocale();
  const t = useTranslations("dashboard.batchQuality");
  const findingTranslations = useTranslations("dashboard.batchQuality.findings.codes");
  const status = getQualityStatus(receipt);
  const config = STATUS_CONFIG[status];
  const StatusIcon = config.icon;

  const validationConfig =
    receipt.validation === "accepted"
      ? { icon: CheckCircle2, variant: "positive" as const }
      : { icon: ShieldAlert, variant: "negative" as const };
  const availabilityConfig =
    receipt.availability === "available"
      ? { icon: CheckCircle2, variant: "positive" as const }
      : receipt.availability === "market_closed"
        ? { icon: MinusCircle, variant: "neutral" as const }
        : { icon: Ban, variant: "negative" as const };
  const completenessConfig =
    receipt.completeness === "complete"
      ? { icon: CheckCircle2, variant: "positive" as const }
      : receipt.completeness === "partial"
        ? { icon: CircleDashed, variant: "warning" as const }
        : { icon: CircleAlert, variant: "negative" as const };
  const freshnessConfig =
    receipt.freshness === "fresh"
      ? { icon: CheckCircle2, variant: "positive" as const }
      : receipt.freshness === "not_applicable"
        ? { icon: MinusCircle, variant: "neutral" as const }
        : { icon: Clock3, variant: "warning" as const };

  return (
    <section
      className="mt-3 overflow-hidden rounded-xl border bg-card shadow-xs"
      role="region"
      aria-labelledby="batch-quality-title"
      aria-live="polite"
      data-quality-status={status}
    >
      <div className="flex flex-col gap-3 border-b p-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-full border bg-muted text-muted-foreground">
            <StatusIcon aria-hidden="true" className="size-4" />
          </div>
          <div>
            <p className="text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase">
              {t("eyebrow")}
            </p>
            <h2 id="batch-quality-title" className="mt-0.5 text-base font-semibold">
              {t(`status.${status}.title`)}
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
              {t(`status.${status}.guidance`)}
            </p>
          </div>
        </div>
        <Badge variant={config.variant} className="ml-12 md:ml-0">
          <StatusIcon aria-hidden="true" />
          {t(`status.${status}.label`)}
        </Badge>
      </div>

      <div className="grid gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
        <div>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-[0.6875rem] font-medium text-muted-foreground">
                {t("metrics.windowStart")}
              </dt>
              <dd className="mt-1 text-xs font-medium">
                <LocalizedDateTime locale={locale} value={receipt.window_start} />
              </dd>
            </div>
            <div>
              <dt className="text-[0.6875rem] font-medium text-muted-foreground">
                {t("metrics.windowEnd")}
              </dt>
              <dd className="mt-1 text-xs font-medium">
                <LocalizedDateTime locale={locale} value={receipt.window_end} />
              </dd>
            </div>
            <div>
              <dt className="text-[0.6875rem] font-medium text-muted-foreground">
                {t("metrics.coverage")}
              </dt>
              <dd className="numeric mt-1 text-xs font-medium">
                {t("metrics.coverageValue", {
                  covered: formatInteger(locale, receipt.counts.covered_instruments),
                  expected: formatInteger(locale, receipt.counts.expected_instruments),
                })}
              </dd>
            </div>
          </dl>

          <dl className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <StateBadge
              label={t("dimensions.validation")}
              value={t(`validation.${receipt.validation}`)}
              {...validationConfig}
            />
            <StateBadge
              label={t("dimensions.availability")}
              value={t(`availability.${receipt.availability}`)}
              {...availabilityConfig}
            />
            <StateBadge
              label={t("dimensions.completeness")}
              value={t(`completeness.${receipt.completeness}`)}
              {...completenessConfig}
            />
            <StateBadge
              label={t("dimensions.freshness")}
              value={t(`freshness.${receipt.freshness}`)}
              {...freshnessConfig}
            />
          </dl>
        </div>

        <div className="rounded-lg border bg-muted/35 p-3">
          <h3 className="text-xs font-semibold">
            {t("findings.title", { count: receipt.counts.findings })}
          </h3>
          {receipt.finding_codes.length === 0 ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("findings.none")}</p>
          ) : (
            <ul className="mt-2 grid gap-1.5 text-xs leading-5">
              {receipt.finding_codes.map((code) => (
                <li key={code} className="flex items-start gap-2">
                  <TriangleAlert
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
                  />
                  <span>{findingTranslations(code)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

export { BatchQualityReceipt };
