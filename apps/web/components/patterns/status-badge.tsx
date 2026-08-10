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

import { Badge, type BadgeProps } from "@/components/ui/badge";

const statusConfig = {
  fixture: { label: "Fixture data", variant: "neutral", icon: Database },
  fresh: { label: "Fresh", variant: "positive", icon: CheckCircle2 },
  delayed: { label: "Delayed", variant: "warning", icon: Clock3 },
  stale: { label: "Stale", variant: "warning", icon: TriangleAlert },
  partial: { label: "Partial", variant: "warning", icon: CircleDashed },
  unavailable: { label: "Unavailable", variant: "negative", icon: Ban },
  market_closed: { label: "Market closed", variant: "neutral", icon: MinusCircle },
  insufficient_data: { label: "Insufficient data", variant: "outline", icon: CircleAlert },
} as const satisfies Record<
  string,
  { label: string; variant: NonNullable<BadgeProps["variant"]>; icon: typeof Database }
>;

export type Status = keyof typeof statusConfig;

export function StatusBadge({ status }: { status: Status }) {
  const config = statusConfig[status];
  const Icon = config.icon;

  return (
    <Badge variant={config.variant} data-status={status}>
      <Icon aria-hidden="true" />
      {config.label}
    </Badge>
  );
}
