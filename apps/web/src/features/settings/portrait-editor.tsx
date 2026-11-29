"use client";

import { type Account, isAccountAvatar } from "@dexera/api-client";
import {
  Delete02Icon,
  ImageUpload01Icon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import { type ComponentProps, type DragEvent, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { Icon } from "@/components/icon/icon";
import { displayName } from "@/lib/account";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson } from "@/lib/web-client";
import { settingsFailure } from "./failure";
import { base64, PictureProblem, preparePicture } from "./picture";
import styles from "./settings.module.css";

/** How long the pen stays a check after a save. */
const DONE_MS = 1600;

const put = (image: string) =>
  webJson(WEB_API.accountAvatar, isAccountAvatar, { method: "PUT", json: { image } });

/** The API reads the type from the bytes and so do browsers, whatever the URL declares. */
const inline = (image: string) => `data:image/png;base64,${image}`;

/** The shown picture's own bytes, so a removal can be undone; null when they can't be read. */
async function bytesOf(src: string): Promise<string | null> {
  try {
    const response = await fetch(src);
    return response.ok ? await base64(await response.blob()) : null;
  } catch {
    return null;
  }
}

/**
 * The picture with a pen on its edge; all of it is the control. Without a picture it opens the
 * file picker, with one it opens a menu. An image can also be dropped on it. Changes show at
 * once and roll back if they fail.
 */
export function PortraitEditor({ account }: { account: Account }) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const { toast, dismiss } = useToastStack();
  // The toast about the last change, which the next one makes stale.
  const last = useRef<string>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [dropping, setDropping] = useState(false);
  // What this page last saved or is saving (null: no picture), ahead of the server's answer.
  const [ahead, setAhead] = useState<string | null>();
  const saved = account.avatar ? WEB_API.avatarImage(account.avatar) : null;
  const src = ahead === undefined ? saved : ahead;

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => setDone(false), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [done]);

  /**
   * Runs one change. `next` shows at once; a failure brings `before` back. The pen turns into a
   * check when it is saved, so a toast shows only when there is something to do: undo or retry.
   * Each toast is new, as one reused while it closes would close with it.
   */
  const change = async (
    before: string | null,
    prepare: () => Promise<{
      next: string | null;
      send: () => Promise<unknown>;
      undo?: () => void;
    }>,
  ) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setDone(false);
    if (last.current) dismiss(last.current);
    try {
      const { next, send, undo } = await prepare();
      setAhead(next);
      await send();
      if (next) setDone(true);
      else {
        last.current = toast({
          type: "success",
          title: "Picture removed",
          ...(undo ? { action: { label: "Undo", onClick: undo } } : {}),
        });
      }
      router.refresh();
    } catch (error) {
      setAhead(before);
      const problem = error instanceof PictureProblem;
      last.current = toast({
        type: "error",
        title: problem ? error.message : settingsFailure(error),
        ...(problem
          ? {}
          : {
              action: { label: "Retry", onClick: () => void change(before, prepare) },
            }),
      });
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    void change(src, async () => {
      const image = await preparePicture(file);
      return { next: inline(image), send: () => put(image) };
    });
  };

  const restore = (image: string) =>
    void change(null, async () => ({
      next: inline(image),
      send: () => put(image),
    }));

  const remove = (shown: string) =>
    void change(shown, async () => {
      const image = await bytesOf(shown);
      return {
        next: null,
        send: () => webEmpty(WEB_API.accountAvatar, { method: "DELETE" }),
        ...(image ? { undo: () => restore(image) } : {}),
      };
    });

  const browse = () => {
    if (!busy.current) input.current?.click();
  };

  // Without a picture there is nothing to choose between, so the menu gives way to the picker.
  const direct: ComponentProps<"button"> = src
    ? {}
    : {
        "aria-haspopup": "dialog",
        onPointerDown: (event) => event.preventDefault(),
        onKeyDown: (event) => {
          if (!["Enter", " ", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          browse();
        },
        onClick: browse,
      };
  const badge = dropping
    ? { key: "drop", icon: ImageUpload01Icon }
    : done
      ? { key: "done", icon: Tick02Icon }
      : { key: "pen", icon: PencilEdit02Icon };
  const swap = reduced
    ? { opacity: 0 }
    : { opacity: 0, scale: 0.6, filter: `blur(${motionTokens.blur.subtle}px)` };
  const shown = { opacity: 1, scale: 1, filter: "blur(0px)" };

  return (
    <>
      {/* The check, in words. */}
      <span className={styles.status} role="status">
        {done ? "Picture saved" : ""}
      </span>
      <input
        ref={input}
        type="file"
        className={styles.fileInput}
        accept="image/png,image/jpeg,image/webp"
        aria-label="Picture file"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after a failure.
          event.target.value = "";
          upload(file);
        }}
      />
      <DropdownMenu
        label="Picture"
        align="start"
        trigger={
          <button
            type="button"
            className={styles.portrait}
            aria-label={src ? "Edit picture" : "Upload picture"}
            aria-busy={saving}
            data-dropping={dropping ? "" : undefined}
            onDragOver={(event: DragEvent) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={(event: DragEvent) => {
              event.preventDefault();
              setDropping(false);
              upload(event.dataTransfer.files[0]);
            }}
            {...direct}
          >
            <span className={styles.faces}>
              {/* Only a change the person made fades over; the server's copy of it swaps unseen. */}
              <AnimatePresence initial={false}>
                <motion.span
                  key={src ?? "initials"}
                  className={styles.faceLayer}
                  initial={swap}
                  animate={shown}
                  exit={{ opacity: 0 }}
                  transition={{
                    duration: motionTokens.duration.standard,
                    ease: [...motionTokens.ease.enter],
                  }}
                >
                  <Avatar
                    className={styles.face}
                    name={displayName(account)}
                    size="xl"
                    {...(src ? { src } : {})}
                  />
                </motion.span>
              </AnimatePresence>
            </span>
            <AnimatePresence>
              {saving && (
                <motion.span
                  className={styles.progress}
                  aria-hidden="true"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: motionTokens.duration.fast }}
                >
                  <span />
                </motion.span>
              )}
            </AnimatePresence>
            <span className={styles.pen} data-done={done ? "" : undefined} aria-hidden="true">
              <AnimatePresence initial={false}>
                <motion.span
                  key={badge.key}
                  className={styles.penIcon}
                  initial={swap}
                  animate={shown}
                  exit={{ ...swap, transition: { duration: motionTokens.duration.instant } }}
                  transition={
                    reduced
                      ? { duration: motionTokens.duration.instant }
                      : {
                          ...motionTokens.spring.snappy,
                          filter: { duration: motionTokens.duration.fast },
                        }
                  }
                >
                  <Icon icon={badge.icon} />
                </motion.span>
              </AnimatePresence>
            </span>
          </button>
        }
        items={[
          {
            label: "Choose another",
            icon: <Icon icon={ImageUpload01Icon} />,
            disabled: saving,
            onSelect: browse,
          },
          {
            label: "Remove",
            icon: <Icon icon={Delete02Icon} />,
            destructive: true,
            disabled: saving,
            onSelect: () => {
              if (src) remove(src);
            },
          },
        ]}
      />
    </>
  );
}
