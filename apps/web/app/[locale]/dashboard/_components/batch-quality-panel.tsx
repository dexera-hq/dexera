"use client";

import * as React from "react";

import { BatchQualityReceipt } from "./batch-quality-receipt";
import { BatchQualityStatePanel, type BatchQualityPanelState } from "./batch-quality-state-panel";
import { parseProviderBatchValidationReceipt } from "./batch-receipt-data";
import type { ProviderBatchValidationReceipt } from "../../../../../../contracts/generated/typescript/contracts";

type BatchQualityState =
  { kind: BatchQualityPanelState } | { kind: "ready"; receipt: ProviderBatchValidationReceipt };

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function BatchQualityPanel() {
  const [state, setState] = React.useState<BatchQualityState>({ kind: "loading" });
  const [retrying, setRetrying] = React.useState(false);
  const request = React.useRef<AbortController | null>(null);

  const loadReceipt = React.useCallback(async (initial: boolean) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const isCurrentRequest = () => request.current === controller && !controller.signal.aborted;
    if (initial) {
      setState({ kind: "loading" });
    } else {
      setRetrying(true);
    }

    try {
      const response = await fetch("/api/v1/batch-validation", { signal: controller.signal });
      if (!response.ok) {
        if (isCurrentRequest()) {
          setState({ kind: "api-unavailable" });
        }
        return;
      }
      let receipt: ProviderBatchValidationReceipt;
      try {
        receipt = parseProviderBatchValidationReceipt((await response.json()) as unknown);
      } catch (error) {
        if (!isAbortError(error) && isCurrentRequest()) {
          setState({ kind: "malformed" });
        }
        return;
      }
      if (isCurrentRequest()) {
        setState({ kind: "ready", receipt });
      }
    } catch (error) {
      if (!isAbortError(error) && isCurrentRequest()) {
        setState({ kind: "api-unavailable" });
      }
    } finally {
      if (isCurrentRequest()) {
        setRetrying(false);
      }
    }
  }, []);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Starts the client-side API load.
    void loadReceipt(true);
    return () => request.current?.abort();
  }, [loadReceipt]);

  if (state.kind === "ready") {
    return <BatchQualityReceipt receipt={state.receipt} />;
  }
  return (
    <BatchQualityStatePanel
      kind={state.kind}
      retrying={retrying}
      onRetry={
        state.kind === "loading"
          ? undefined
          : () => {
              void loadReceipt(false);
            }
      }
    />
  );
}
