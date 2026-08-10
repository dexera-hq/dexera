"use client";

import { BarChart3, Gauge, Info, RefreshCw, Save, ShieldCheck, TrendingUp } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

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

const freshCount = fxRows.filter((row) => row.freshness === "fresh").length;
const delayedCount = fxRows.filter((row) => row.freshness === "delayed").length;

function MarketOverview({ onPreviewError }: { onPreviewError: () => void }) {
  const reduceMotion = useReducedMotion();
  const { toast } = useToast();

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
                Design system
              </Badge>
            </div>
            <h1 className="mt-3 text-2xl font-semibold tracking-[-0.035em] md:text-3xl">
              FX market context
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">
              Find the pairs that deserve attention, then inspect the evidence, freshness, and
              uncertainty behind each move.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Dialog>
              <DialogTrigger render={<Button variant="outline" />}>
                <Info aria-hidden="true" />
                Methodology
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                  <DialogTitle>Explainable by construction</DialogTitle>
                  <DialogDescription>
                    Dexera uses inspectable evidence and never presents a prediction or personalized
                    recommendation.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-2 text-xs leading-5">
                  <div className="rounded-md border p-3">
                    <strong>Evidence over predictions.</strong>
                    <p className="mt-1 text-muted-foreground">
                      Every driver carries a source, timestamp, confidence, and uncertainty
                      statement.
                    </p>
                  </div>
                  <div className="rounded-md border p-3">
                    <strong>Freshness stays visible.</strong>
                    <p className="mt-1 text-muted-foreground">
                      Delayed, stale, partial, and unavailable results remain valid outcomes.
                    </p>
                  </div>
                </div>
                <DialogFooter showCloseButton>
                  <Button variant="destructive" onClick={onPreviewError}>
                    Show error state
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Button
              onClick={() =>
                toast({
                  title: "Screen saved",
                  description: "Your FX Explorer settings were saved locally.",
                  tone: "success",
                })
              }
            >
              <Save aria-hidden="true" />
              Save screen
            </Button>
          </div>
        </div>
      </motion.section>

      <section
        className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Market metrics"
      >
        <MetricCard
          label="Pairs advancing"
          value="9 / 16"
          detail="56% breadth"
          trend="up"
          tone="positive"
          icon={<TrendingUp className="size-4" />}
          index={0}
        />
        <MetricCard
          label="Largest move"
          value="USD/JPY"
          detail="−0.71%"
          trend="down"
          tone="warning"
          icon={<BarChart3 className="size-4" />}
          index={1}
        />
        <MetricCard
          label="Fresh coverage"
          value={`${String(freshCount)} / ${String(fxRows.length)}`}
          detail={`${String(delayedCount)} delayed`}
          trend="flat"
          icon={<RefreshCw className="size-4" />}
          index={2}
        />
        <MetricCard
          label="Evidence refs"
          value="53"
          detail="4 unavailable"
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
