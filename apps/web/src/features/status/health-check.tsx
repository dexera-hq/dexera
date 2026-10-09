"use client";

import { parseHealthResponse } from "@dexera/api-client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { WEB_API } from "@/lib/web-api";
import styles from "./status.module.css";

type CheckState = "idle" | "checking" | "connected" | "unavailable";

const messages: Record<CheckState, string> = {
  idle: "Ready to check the API connection.",
  checking: "Checking API…",
  connected: "API connected",
  unavailable: "API unavailable",
};

export function HealthCheck() {
  const [state, setState] = useState<CheckState>("idle");
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  async function checkHealth() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState("checking");

    try {
      const response = await fetch(WEB_API.health, {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) throw new Error("API health check failed");
      parseHealthResponse(await response.json());
      if (!controller.signal.aborted) setState("connected");
    } catch {
      if (!controller.signal.aborted) setState("unavailable");
    }
  }

  return (
    <div className={styles.check}>
      <Button
        type="button"
        variant="secondary"
        loading={state === "checking"}
        disabled={state === "checking"}
        onClick={checkHealth}
      >
        Check API
      </Button>
      <p role="status" aria-live="polite" aria-atomic="true" className={styles.result}>
        {messages[state]}
      </p>
    </div>
  );
}
