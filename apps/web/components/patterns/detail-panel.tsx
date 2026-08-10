import { BarChart3, Clock3, Database, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { StatusBadge, type Status } from "@/components/patterns/status-badge";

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
  const change = Number(props.changePercent);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-pattern="detail-panel">
      <div className="border-b p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Pair intelligence
          </span>
          <StatusBadge status={props.freshness} />
        </div>
        <div className="mt-4 flex items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">{props.instrument}</h2>
            <p className="numeric mt-1 text-sm text-muted-foreground">{props.price}</p>
          </div>
          <Badge variant={change >= 0 ? "positive" : "negative"}>
            {change >= 0 ? "+" : ""}
            {props.changePercent}%
          </Badge>
        </div>
      </div>

      <div className="space-y-5 p-4">
        <section aria-labelledby="driver-heading">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <BarChart3 aria-hidden="true" className="size-3.5" />
            <h3 id="driver-heading" className="font-medium uppercase tracking-wide">
              Credible driver
            </h3>
          </div>
          <p className="mt-2 text-sm leading-6">{props.driver}</p>
          <p className="mt-2 rounded-md bg-warning px-2.5 py-2 text-xs leading-5 text-warning-foreground">
            Uncertainty: {props.uncertainty}
          </p>
        </section>

        <section className="grid grid-cols-2 gap-2" aria-label="Evidence summary">
          <div className="rounded-md border p-2.5">
            <ShieldCheck aria-hidden="true" className="size-4 text-positive-foreground" />
            <p className="mt-2 text-xs text-muted-foreground">Confidence</p>
            <p className="mt-0.5 text-sm font-semibold capitalize">{props.confidence}</p>
          </div>
          <div className="rounded-md border p-2.5">
            <Database aria-hidden="true" className="size-4 text-info-foreground" />
            <p className="mt-2 text-xs text-muted-foreground">Evidence</p>
            <p className="mt-0.5 text-sm font-semibold">{props.evidenceCount} references</p>
          </div>
        </section>

        <section className="rounded-md border bg-muted/40 p-3 text-xs" aria-label="Provenance">
          <div className="flex gap-2">
            <Clock3 aria-hidden="true" className="mt-0.5 size-3.5 text-muted-foreground" />
            <div>
              <p className="font-medium">Observed</p>
              <time
                className="numeric mt-0.5 block text-muted-foreground"
                dateTime={props.observedAt}
              >
                {props.observedAt}
              </time>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Database aria-hidden="true" className="mt-0.5 size-3.5 text-muted-foreground" />
            <div className="min-w-0">
              <p className="font-medium">Source</p>
              <p className="numeric mt-0.5 break-all text-muted-foreground">{props.sourceId}</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

export type { DetailPanelProps };
