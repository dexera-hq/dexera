"use client";

import * as React from "react";

import { CatalogContent } from "./catalog-content";
import { parseInstrumentCatalog } from "./catalog-data";
import { CatalogStatePanel } from "./catalog-state-panel";
import type { InstrumentCatalog } from "../../../../../../contracts/generated/typescript/contracts";

type CatalogState =
  | { kind: "loading" }
  | { kind: "ready"; catalog: InstrumentCatalog }
  | { kind: "api-unavailable" }
  | { kind: "contract-invalid" };

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function CatalogDashboard() {
  const [state, setState] = React.useState<CatalogState>({ kind: "loading" });
  const [retrying, setRetrying] = React.useState(false);
  const request = React.useRef<AbortController | null>(null);

  const loadCatalog = React.useCallback(async (initial: boolean) => {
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
      const response = await fetch("/api/v1/catalog", { signal: controller.signal });
      if (!response.ok) {
        if (isCurrentRequest()) {
          setState({ kind: "api-unavailable" });
        }
        return;
      }
      let catalog: InstrumentCatalog;
      try {
        catalog = parseInstrumentCatalog((await response.json()) as unknown);
      } catch (error) {
        if (!isAbortError(error) && isCurrentRequest()) {
          setState({ kind: "contract-invalid" });
        }
        return;
      }
      if (isCurrentRequest()) {
        setState({ kind: "ready", catalog });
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
    void loadCatalog(true);
    return () => request.current?.abort();
  }, [loadCatalog]);

  if (state.kind === "loading") {
    return <CatalogStatePanel kind="loading" />;
  }
  if (state.kind !== "ready") {
    return (
      <CatalogStatePanel
        kind={state.kind}
        retrying={retrying}
        onRetry={() => {
          void loadCatalog(false);
        }}
      />
    );
  }
  return <CatalogContent catalog={state.catalog} />;
}
