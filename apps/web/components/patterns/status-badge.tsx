import {
  Ban,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  Database,
  MinusCircle,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge, type BadgeProps } from "@/components/ui/badge";

const statusConfig = {
  fixture: { variant: "neutral", icon: Database },
  fresh: { variant: "positive", icon: CheckCircle2 },
  delayed: { variant: "warning", icon: Clock3 },
  stale: { variant: "warning", icon: TriangleAlert },
  partial: { variant: "warning", icon: CircleDashed },
  unavailable: { variant: "negative", icon: Ban },
  market_closed: { variant: "neutral", icon: MinusCircle },
  insufficient_data: { variant: "outline", icon: CircleAlert },
} as const satisfies Record<
  string,
  { variant: NonNullable<BadgeProps["variant"]>; icon: typeof Database }
>;

export type Status = keyof typeof statusConfig;

export function StatusBadge({ status }: { status: Status }) {
  const t = useTranslations("ui.status");
  const config = statusConfig[status];
  const Icon = config.icon;

  return (
    <Badge variant={config.variant} data-status={status}>
      <Icon aria-hidden="true" />
      {t(status)}
    </Badge>
  );
}
