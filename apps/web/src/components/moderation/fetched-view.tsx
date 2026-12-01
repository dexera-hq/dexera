"use client";

import type { ReactNode } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Loading } from "@/components/loading/loading";
import type { Fetched } from "@/lib/use-fetched";

/** A list that loads: its skeleton, why it failed with a retry, or what it holds. */
export function FetchedView<T>({
  state,
  label,
  sample,
  fill,
  problem = (alert) => alert,
  onRetry,
  children,
}: {
  state: Fetched<T>;
  label: string;
  /** The list's own layout, as `Loading` asks. */
  sample: ReactNode;
  /** Wraps why it failed, where it needs room around it. */
  problem?: (alert: ReactNode) => ReactNode;
  /** As `Loading` has it: its parent sets the height. */
  fill?: boolean;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  return (
    <Loading loading={state.kind === "loading"} label={label} sample={sample} fill={fill ?? false}>
      {() =>
        state.kind === "ready"
          ? children(state.data)
          : state.kind === "error"
            ? problem(
                <Alert tone="danger" title={state.message}>
                  <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
                    Try again
                  </Button>
                </Alert>,
              )
            : null
      }
    </Loading>
  );
}
