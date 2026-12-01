"use client";

import { useMemo } from "react";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { leaveIfSignedOut } from "@/lib/login";
import { failureMessage } from "@/lib/web-client";

/** Says in a toast what became of something done at once: that it was, with Undo, or why not. */
export function useOutcome() {
  const { toast } = useToastStack();
  return useMemo(() => {
    const failed = (error: unknown) => {
      if (!leaveIfSignedOut(error)) toast({ type: "error", title: failureMessage(error) });
    };
    const done = (title: string, undo?: () => Promise<unknown>) =>
      toast({
        type: "success",
        title,
        ...(undo ? { action: { label: "Undo", onClick: () => void undo().catch(failed) } } : {}),
      });
    return { done, failed };
  }, [toast]);
}
