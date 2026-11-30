"use client";

import { type ComponentProps, useSyncExternalStore } from "react";
import { ResizablePanels } from "@/components/arc/resizable-panels/resizable-panels";
import { PHONE_LAYOUT } from "@/lib/layout";
import { isPaneId, PANES, type PaneId, type PaneState, rememberPane } from "@/lib/ui-preferences";
import styles from "./panes.module.css";

const isPhone = () => window.matchMedia(PHONE_LAYOUT).matches;
const onServer = () => false;
function watchPhone(listener: () => void) {
  const query = window.matchMedia(PHONE_LAYOUT);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/**
 * Arc's resizable panels as the app uses them: a pane named in `PANES` is remembered for the
 * viewer, and on phones the panes are one under the other, by CSS alone.
 */
export function Panes({
  className,
  ...props
}: Omit<ComponentProps<typeof ResizablePanels>, "onLayoutChange" | "stacked">) {
  const stacked = useSyncExternalStore(watchPhone, isPhone, onServer);
  return (
    <ResizablePanels
      {...props}
      className={`${styles.panes} ${className ?? ""}`}
      stacked={stacked}
      onLayoutChange={(_, panels) => {
        for (const { id, width, collapsed } of panels) {
          if (isPaneId(id)) rememberPane(id, { width, collapsed });
        }
      }}
    />
  );
}

/** A remembered pane's part of `ResizablePanel`'s props: its limits and the layout to start from. */
export function paneProps(id: PaneId, state: PaneState) {
  const { min, max, initial, collapsed } = PANES[id];
  return {
    id,
    fixed: true,
    collapsible: true,
    minSize: min,
    maxSize: max,
    resetSize: initial,
    collapsedSize: collapsed,
    defaultSize: state.width,
    defaultCollapsed: state.collapsed,
  };
}
