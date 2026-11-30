"use client";

import { isOneOf } from "@dexera/api-client";
import { type ComponentProps, type Ref, useState } from "react";
import { ResizablePanels } from "@/components/arc/resizable-panels/resizable-panels";
import {
  FLEXIBLE_PANES,
  type FlexiblePaneId,
  PANE_IDS,
  PANES,
  type PaneId,
  type PaneState,
  rememberPane,
  startingPane,
} from "@/lib/panes";
import { PHONE_LAYOUT, useMedia } from "@/lib/use-media";
import styles from "./panes.module.css";

/** Collapses a pane, or brings it back, from a control outside its divider. */
export type PanesHandle = { toggle(id: PaneId): void };

type Props = Pick<ComponentProps<typeof ResizablePanels>, "label" | "children" | "className"> & {
  /** Called as a pane starts to collapse or restore. */
  onCollapsedChange?: (id: PaneId, collapsed: boolean) => void;
  ref?: Ref<PanesHandle>;
};

/**
 * Arc's resizable panels as the app uses them: a pane of `PANES` is remembered for the viewer, and
 * on phones the panes are one under the other, by CSS alone.
 */
export function Panes({ className, onCollapsedChange, ...props }: Props) {
  const stacked = useMedia(PHONE_LAYOUT, false);
  return (
    <ResizablePanels
      {...props}
      className={`${styles.panes} ${className ?? ""}`}
      stacked={stacked}
      onCollapsedChange={(id, collapsed) => {
        if (isOneOf(PANE_IDS, id)) onCollapsedChange?.(id, collapsed);
      }}
      onLayoutChange={(_, panels) => {
        for (const { id, width, collapsed } of panels) {
          if (isOneOf(PANE_IDS, id)) rememberPane(id, { width, collapsed });
        }
      }}
    />
  );
}

/** A remembered pane: the state it starts from, and its part of `ResizablePanel`'s props. */
export function usePane(id: PaneId, served: PaneState) {
  const [start] = useState(() => startingPane(id, served));
  const { label, min, max, initial, collapsed } = PANES[id];
  const props = {
    id,
    label,
    fixed: true,
    collapsible: true,
    minSize: min,
    maxSize: max,
    resetSize: initial,
    collapsedSize: collapsed,
    defaultSize: start.width,
    defaultCollapsed: start.collapsed,
  };
  return { start, props };
}

/** The `ResizablePanel` props of a pane that takes whatever the others leave. */
export function flexiblePane(id: FlexiblePaneId) {
  const { label, min } = FLEXIBLE_PANES[id];
  // Its share is of what is left, all of it, so any will do.
  return { id, label, minSize: min, defaultSize: 100 };
}
