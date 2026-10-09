"use client";

import { isHealthResponse } from "@dexera/api-client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { WEB_API } from "@/lib/web-api";
import { webJson } from "@/lib/web-client";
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
      await webJson(WEB_API.health, isHealthResponse, {
        signal: controller.signal,
        timeoutMs: 5_000,
      });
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
