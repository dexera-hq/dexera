"use client";

import * as React from "react";
import { Ban, CheckCircle2, CircleDashed } from "lucide-react";
import { useTranslations } from "next-intl";

import type { CatalogInstrument } from "./catalog-data";
import type { DataGridColumn } from "@/components/patterns/data-grid";
import { Badge, type BadgeProps } from "@/components/ui/badge";

type Availability = CatalogInstrument["availability"];
type AvailabilityReason = Exclude<Availability, { state: "enabled" }>["reason"];

const reasonKeys = {
  provider_approval_pending: "availability.reasons.providerApprovalPending",
  coverage_unverified: "availability.reasons.coverageUnverified",
  data_not_licensed: "availability.reasons.dataNotLicensed",
  temporarily_unavailable: "availability.reasons.temporarilyUnavailable",
  outside_mvp_universe: "availability.reasons.outsideMvpUniverse",
  insufficient_liquidity: "availability.reasons.insufficientLiquidity",
  data_quality_not_approved: "availability.reasons.dataQualityNotApproved",
} as const satisfies Record<AvailabilityReason, string>;

function AvailabilityBadge({ availability }: { availability: Availability }) {
  const t = useTranslations("dashboard");
  const config: Record<
    Availability["state"],
    {
      label: "availability.supported" | "availability.unavailable" | "availability.excluded";
      icon: typeof CheckCircle2;
      variant: NonNullable<BadgeProps["variant"]>;
    }
  > = {
    enabled: { label: "availability.supported", icon: CheckCircle2, variant: "positive" },
    unavailable: { label: "availability.unavailable", icon: Ban, variant: "negative" },
    intentionally_excluded: {
      label: "availability.excluded",
      icon: CircleDashed,
      variant: "warning",
    },
  };
  const { label, icon: Icon, variant } = config[availability.state];
  return (
    <Badge variant={variant} data-availability={availability.state}>
      <Icon aria-hidden="true" />
      {t(label)}
    </Badge>
  );
}

function availabilityReason(
  availability: Availability,
): (typeof reasonKeys)[AvailabilityReason] | null {
  return availability.state === "enabled" ? null : reasonKeys[availability.reason];
}

export function useCatalogColumns(): DataGridColumn<CatalogInstrument>[] {
  const t = useTranslations("dashboard");
  return React.useMemo(
    () => [
      {
        id: "symbol",
        header: t("table.pair"),
        accessor: (instrument) => <span className="font-semibold">{instrument.symbol}</span>,
        sortValue: (instrument) => instrument.symbol,
        filterValue: (instrument) => `${instrument.symbol} ${instrument.display_name}`,
        hideable: false,
      },
      {
        id: "name",
        header: t("table.name"),
        accessor: (instrument) => (
          <span className="text-muted-foreground">{instrument.display_name}</span>
        ),
        sortValue: (instrument) => instrument.display_name,
      },
      {
        id: "availability",
        header: t("table.availability"),
        accessor: (instrument) => <AvailabilityBadge availability={instrument.availability} />,
        sortValue: (instrument) => instrument.availability.state,
        filterValue: (instrument) =>
          t(
            `availability.${instrument.availability.state === "enabled" ? "supported" : instrument.availability.state === "unavailable" ? "unavailable" : "excluded"}`,
          ),
        hideable: false,
      },
      {
        id: "reason",
        header: t("table.reason"),
        accessor: (instrument) => {
          const reason = availabilityReason(instrument.availability);
          return reason ? (
            <span>{t(reason)}</span>
          ) : (
            <span className="text-muted-foreground">{t("availability.eligible")}</span>
          );
        },
        sortValue: (instrument) => availabilityReason(instrument.availability) ?? "",
        filterValue: (instrument) => {
          const reason = availabilityReason(instrument.availability);
          return reason ? t(reason) : t("availability.eligible");
        },
      },
      {
        id: "policy",
        header: t("table.policy"),
        accessor: () => <span>{t("policy.rowLabel")}</span>,
        sortValue: (instrument) => instrument.freshness_policy_id,
      },
    ],
    [t],
  );
}
