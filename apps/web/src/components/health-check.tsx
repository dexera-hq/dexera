"use client";

import { parseHealthResponse } from "@dexera/api-client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/motion/button/base";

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
      const response = await fetch("/api/health", {
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      });

      if (!response.ok) {
        throw new Error("API health check failed");
      }

      parseHealthResponse(await response.json());
      if (!controller.signal.aborted) setState("connected");
    } catch {
      if (!controller.signal.aborted) setState("unavailable");
    }
  }

  return (
    <div className="mt-8 flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:gap-5">
      <Button
        type="button"
        disabled={state === "checking"}
        onClick={checkHealth}
        className="min-h-11 px-5 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        Check API
      </Button>
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="text-sm text-muted-foreground"
      >
        {messages[state]}
      </p>
    </div>
  );
}
