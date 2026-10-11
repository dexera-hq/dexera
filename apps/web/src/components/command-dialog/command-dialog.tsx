"use client";

import type { ComponentProps, RefObject } from "react";
import { CommandPalette } from "@/components/arc/command-palette/command-palette";
import { DialogContent } from "@/components/arc/dialog/dialog";
import { focusOnClose } from "@/lib/focus";
import { useShortcut } from "@/lib/shortcut";
import styles from "./command-dialog.module.css";

/**
 * A search as a dialog's whole content, focused when it opens: the dialog is the surface, so the
 * palette drops its own frame. Render it inside a `Dialog`, and close it from `onSelect`. `dialogClassName` may set
 * `--command-dialog-width`; `className` sets the palette's sizing hooks.
 */
export function CommandDialog({
  title,
  dialogClassName,
  returnFocus,
  className,
  ...palette
}: Omit<ComponentProps<typeof CommandPalette>, "autoFocus" | "resetOnSelect" | "shortcut"> & {
  title: string;
  dialogClassName?: string;
  /** Where focus goes as it closes, for a dialog opened without a `DialogTrigger`. */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const shortcut = useShortcut("K");
  return (
    <DialogContent
      title={title}
      className={`${styles.dialog} ${dialogClassName ?? ""}`}
      flush
      onCloseAutoFocus={returnFocus && ((event) => focusOnClose(event, returnFocus.current))}
      // Escape in a field with a query clears it first, as the palette does on its own.
      onEscapeKeyDown={(event) => {
        if (event.target instanceof HTMLInputElement && event.target.value) event.preventDefault();
      }}
    >
      {/* The caller closes the dialog on select, so the palette keeps its results as it leaves. */}
      <CommandPalette
        {...palette}
        className={`${styles.palette} ${className ?? ""}`}
        autoFocus
        resetOnSelect={false}
        shortcut={shortcut}
      />
    </DialogContent>
  );
}
