"use client";

import type { ReactNode } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Loading, SampleCircle, SampleRows } from "@/components/loading/loading";
import type { Fetched } from "@/lib/use-fetched";
import styles from "./moderation.module.css";

/** A list that loads: its skeleton, why it failed with a retry, or what it holds. */
export function FetchedView<T>({
  state,
  label,
  onRetry,
  children,
}: {
  state: Fetched<T>;
  label: string;
  onRetry: () => void;
  children: (data: T) => ReactNode;
}) {
  return (
    <Loading
      loading={state.kind === "loading"}
      label={label}
      sample={
        <SampleRows row={styles.row} icon={<SampleCircle size={32} />}>
          <span className={styles.text}>Filler for a person</span>
        </SampleRows>
      }
    >
      {() =>
        state.kind === "ready" ? (
          children(state.data)
        ) : state.kind === "error" ? (
          <Alert tone="danger" title={state.message}>
            <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          </Alert>
        ) : null
      }
    </Loading>
  );
}
