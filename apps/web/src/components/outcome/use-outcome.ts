"use client";

import { useMemo } from "react";
import { showToast } from "@/components/toast/toast";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";

/** Says in a toast what became of something done at once: that it was, with Undo, or why not. */
export function useOutcome() {
  return useMemo(() => {
    const failed = (error: unknown) => {
      if (!leaveIfSignedOut(error)) showToast({ type: "error", title: failureMessage(error) });
    };
    const done = (title: string, undo?: () => Promise<unknown>) =>
      showToast({
        type: "success",
        title,
        ...(undo ? { action: { label: "Undo", onClick: () => void undo().catch(failed) } } : {}),
      });
    return { done, failed };
  }, []);
}
