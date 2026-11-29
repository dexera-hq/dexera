"use client";

import type { Account } from "@dexera/api-client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { leaveIfSignedOut } from "@/lib/login";
import { WEB_API } from "@/lib/web-api";
import { failureMessage } from "@/lib/web-client";
import { fetchPicture, removePicture, savePicture } from "./api";
import { inlineSrc, type Picture, PictureProblem, preparePicture } from "./picture";

/** How long a save is shown as done. */
const DONE_MS = 1600;

/** What one change does: what to show at once, the request, and how to take it back. */
type Change = {
  next: string | null;
  send: () => Promise<unknown>;
  undo?: (() => void) | undefined;
};

/**
 * The account's picture and its changes. A change shows at once and rolls back if it fails. A
 * save ends in `done`; a toast shows only when there is something to do: undo or retry.
 */
export function usePicture(account: Account) {
  const router = useRouter();
  const { toast, dismiss } = useToastStack();
  // The toast about the last change, which the next one makes stale. Each is new, as one reused
  // while it closes would close with it.
  const last = useRef<string>(undefined);
  const busy = useRef(false);
  const [phase, setPhase] = useState<"idle" | "saving" | "done">("idle");
  // What this page last saved or is saving (null: no picture), ahead of the server's answer.
  const [ahead, setAhead] = useState<string | null>();
  const saved = account.avatar ? WEB_API.avatarImage(account.avatar) : null;
  const src = ahead === undefined ? saved : ahead;

  useEffect(() => {
    if (phase !== "done") return;
    const timer = window.setTimeout(() => setPhase("idle"), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const change = async (before: string | null, prepare: () => Promise<Change>) => {
    if (busy.current) return;
    busy.current = true;
    setPhase("saving");
    if (last.current) dismiss(last.current);
    try {
      const { next, send, undo } = await prepare();
      setAhead(next);
      await send();
      setPhase(next ? "done" : "idle");
      if (!next) {
        last.current = toast({
          type: "success",
          title: "Picture removed",
          ...(undo ? { action: { label: "Undo", onClick: undo } } : {}),
        });
      }
      router.refresh();
    } catch (error) {
      setAhead(before);
      setPhase("idle");
      if (leaveIfSignedOut(error)) return;
      const problem = error instanceof PictureProblem;
      last.current = toast({
        type: "error",
        title: problem ? error.message : failureMessage(error),
        // Trying the same file again would not help.
        ...(problem
          ? {}
          : { action: { label: "Retry", onClick: () => void change(before, prepare) } }),
      });
    } finally {
      busy.current = false;
    }
  };

  const showing = (picture: Picture): Change => ({
    next: inlineSrc(picture),
    send: () => savePicture(picture),
  });

  return {
    src,
    phase,
    upload: (file: File) => void change(src, async () => showing(await preparePicture(file))),
    remove: (shown: string) =>
      void change(shown, async () => {
        const picture = await fetchPicture(shown);
        return {
          next: null,
          send: removePicture,
          undo: picture ? () => void change(null, async () => showing(picture)) : undefined,
        };
      }),
  };
}
