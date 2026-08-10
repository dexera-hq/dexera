"use client";

import type * as React from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type MetricTrend = "up" | "down" | "flat";

interface MetricCardProps {
  label: string;
  value: string;
  detail: string;
  trend?: MetricTrend;
  tone?: "neutral" | "positive" | "warning";
  icon?: React.ReactNode;
  index?: number;
}

const trendIcon = { up: ArrowUpRight, down: ArrowDownRight, flat: Minus } as const;

export function MetricCard({
  label,
  value,
  detail,
  trend = "flat",
  tone = "neutral",
  icon,
  index = 0,
}: MetricCardProps) {
  const reduceMotion = useReducedMotion();
  const TrendIcon = trendIcon[trend];

  return (
    <motion.article
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0.01 : 0.18, delay: reduceMotion ? 0 : index * 0.035 }}
      className="rounded-lg border bg-card p-3.5 shadow-xs"
    >
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="font-medium">{label}</span>
        <span aria-hidden="true">{icon}</span>
      </div>
      <div className="mt-3 flex items-end justify-between gap-3">
        <strong className="numeric text-2xl leading-none font-semibold tracking-tight">
          {value}
        </strong>
        <Badge
          variant={tone === "positive" ? "positive" : tone === "warning" ? "warning" : "neutral"}
          className={cn("font-medium", trend === "flat" && "text-muted-foreground")}
        >
          <TrendIcon aria-hidden="true" />
          {detail}
        </Badge>
      </div>
    </motion.article>
  );
}

export type { MetricCardProps, MetricTrend };
