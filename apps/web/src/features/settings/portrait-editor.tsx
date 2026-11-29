"use client";

import { type Account, AVATAR_TYPES } from "@dexera/api-client";
import {
  Delete02Icon,
  ImageUpload01Icon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ComponentProps, type DragEvent, useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Icon } from "@/components/icon/icon";
import { Swap } from "@/components/swap/swap";
import { displayName } from "@/lib/account";
import styles from "./settings.module.css";
import { usePicture } from "./use-picture";

/**
 * The picture with a pen on its edge; all of it is the control. Without a picture it opens the
 * file picker, with one it opens a menu. An image can also be dropped on it. Changes show at
 * once and roll back if they fail.
 */
export function PortraitEditor({ account }: { account: Account }) {
  const reduced = useReducedMotion();
  const { src, phase, upload, remove } = usePicture(account);
  const input = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const saving = phase === "saving";
  const done = phase === "done";

  const choose = (files: FileList | null) => {
    const file = files?.[0];
    if (file) upload(file);
  };
  const browse = () => {
    if (!saving) input.current?.click();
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
      <span className={styles.hidden} role="status">
        {done ? "Picture saved" : ""}
      </span>
      <input
        ref={input}
        type="file"
        className={styles.hidden}
        accept={AVATAR_TYPES.join(",")}
        aria-label="Picture file"
        tabIndex={-1}
        onChange={(event) => {
          choose(event.target.files);
          // The same file can be chosen again after a failure.
          event.target.value = "";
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
              choose(event.dataTransfer.files);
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
              <Swap id={badge.key}>
                <Icon icon={badge.icon} />
              </Swap>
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
