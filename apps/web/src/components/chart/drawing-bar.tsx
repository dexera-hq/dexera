"use client";

import { Delete02Icon, DragDropVerticalIcon, Settings02Icon } from "@hugeicons/core-free-icons";
import {
  AnimatePresence,
  motion,
  useDragControls,
  useIsPresent,
  useMotionValue,
} from "motion/react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { isEditingColor } from "@/components/arc/color-picker/color-picker";
import {
  FloatingButtonGroup,
  type FloatingButtonGroupItem,
} from "@/components/arc/floating-button-group/floating-button-group";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/arc/popover/popover";
import { Icon } from "@/components/icon/icon";
import { focusOnClose } from "@/lib/focus";
import styles from "./chart.module.css";
import { ChartColorPicker, useChartColors } from "./chart-colors";
import type { DrawingTool } from "./drawings/drawing-tool";
import { OptionsForm } from "./options-form";
import { chartColor } from "./palette";
import { usePop } from "./pop";
import type { ChartItemChange, Drawing } from "./types";
import { visibilityAction, visibilityIcon } from "./visibility";

/** The selected drawing and its tool. */
export type DrawingSelection = { drawing: Drawing; tool: DrawingTool };

/**
 * The plot's layer for the selected drawing's floating toolbar: it pops in at the top center (at
 * the bottom left on phones) and the person drags it anywhere on the plot by its grip. Where they
 * left it is kept while it comes and goes with the selection.
 */
export function DrawingBar({
  selection,
  onChange,
  onRemove,
  onLeave,
}: {
  selection: DrawingSelection | null;
  onChange: (id: string, change: ChartItemChange) => void;
  onRemove: (id: string) => void;
  /** After the bar's Hide or Remove takes it away, so focus can go back to the plot. */
  onLeave: () => void;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const drag = useDragControls();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const pop = usePop();
  return (
    <div ref={plot} className={styles.plot}>
      <AnimatePresence initial={false}>
        {selection && (
          // The outer box moves with the drag and the inner one pops, so the drag measures the
          // bar at its full size.
          <motion.div
            key="selection"
            className={styles.selection}
            style={{ x, y }}
            drag
            dragControls={drag}
            dragListener={false}
            dragConstraints={plot}
            dragElastic={0}
            dragMomentum={false}
          >
            <motion.div {...pop}>
              <DrawingActions
                key={selection.drawing.id}
                {...selection}
                onChange={(change) => onChange(selection.drawing.id, change)}
                onRemove={() => onRemove(selection.drawing.id)}
                onLeave={onLeave}
                onGrab={(event) => drag.start(event)}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The panel a bar button opens under the bar. */
type Panel = "color" | "settings";

/**
 * The selected drawing's actions: its color, its settings, hiding and removal. Colors are picked
 * only here for now. The grip hands a press to the layer's drag through `onGrab`.
 */
function DrawingActions({
  drawing,
  tool,
  onChange,
  onRemove,
  onLeave,
  onGrab,
}: DrawingSelection & {
  onChange: (change: ChartItemChange) => void;
  onRemove: () => void;
  onLeave: () => void;
  onGrab: (event: PointerEvent) => void;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  // The panel last opened stays in the popover while it plays its exit.
  const [shown, setShown] = useState<Panel>("color");
  const toggle = (next: Panel) => {
    setShown(next);
    setPanel((current) => (current === next ? null : next));
  };
  const bar = useRef<HTMLDivElement>(null);
  const colors = useChartColors();
  const name = tool.name.toLowerCase();
  // Each panel's button, by its label: the panel's focus goes back to it as it closes.
  const panelLabel: Record<Panel, string> = { color: "Color", settings: `${tool.name} settings` };
  // The panel closes first, so it plays its exit rather than leaving with the bar.
  const leave = (action: () => void) => {
    setPanel(null);
    action();
    onLeave();
  };
  // The drawing went another way (another tab removed or hid it): an open panel closes the same.
  const present = useIsPresent();
  useEffect(() => {
    if (present || panel === null) return;
    setPanel(null);
    onLeave();
  }, [present, panel, onLeave]);
  const items: FloatingButtonGroupItem[] = [
    {
      id: "color",
      label: panelLabel.color,
      icon: (
        <span
          className={styles.colorDot}
          style={colors ? { "--swatch": chartColor(colors.theme, drawing.color) } : undefined}
        />
      ),
      expanded: panel === "color",
      onSelect: () => toggle("color"),
    },
    // A tool without options has no settings to open.
    ...(Object.keys(tool.options).length > 0
      ? [
          {
            id: "settings",
            label: panelLabel.settings,
            icon: <Icon icon={Settings02Icon} />,
            expanded: panel === "settings",
            onSelect: () => toggle("settings"),
          },
        ]
      : []),
    {
      id: "hide",
      // Only a shown drawing can be selected, so this hides it.
      label: `${visibilityAction(false)} ${name}`,
      icon: <Icon icon={visibilityIcon(false)} />,
      onSelect: () => leave(() => onChange({ hidden: true })),
    },
    {
      id: "remove",
      label: `Remove ${name}`,
      icon: <Icon icon={Delete02Icon} />,
      onSelect: () => leave(onRemove),
    },
  ];
  return (
    <Popover open={panel !== null} onOpenChange={(open) => !open && setPanel(null)}>
      <PopoverAnchor ref={bar} className={styles.drawingBar}>
        <FloatingButtonGroup
          label={`${tool.name} actions`}
          items={items}
          variant="floating"
          size="sm"
          iconOnly
          tooltipSide="bottom"
          leading={
            <span
              className={styles.grip}
              onPointerDown={(event) => {
                // A drag, not the start of a text selection across the page.
                event.preventDefault();
                onGrab(event);
              }}
              aria-hidden
            >
              <Icon icon={DragDropVerticalIcon} />
            </span>
          }
        />
      </PopoverAnchor>
      <PopoverContent
        className={shown === "color" ? styles.colorPanel : styles.settings}
        aria-label={panelLabel[shown]}
        // Escape in the picker's text field drops what was typed rather than closing the panel.
        onEscapeKeyDown={(event) => {
          if (isEditingColor(event.target)) event.preventDefault();
        }}
        // Anchored rather than triggered, so focus goes back to the button that opened it.
        onCloseAutoFocus={(event) =>
          focusOnClose(
            event,
            bar.current?.querySelector<HTMLElement>(
              `[aria-label="${CSS.escape(panelLabel[shown])}"]`,
            ),
          )
        }
        // The bar's buttons toggle the panel themselves; a press on one is not a press outside.
        onInteractOutside={(event) => {
          const { target } = event;
          if (target instanceof Node && bar.current?.contains(target)) event.preventDefault();
        }}
      >
        {shown === "color" ? (
          <ChartColorPicker
            value={drawing.color}
            onChange={(color) => onChange({ color })}
            onDone={() => setPanel(null)}
          />
        ) : (
          <OptionsForm
            schema={tool.options}
            values={drawing.options}
            onChange={(options) => onChange({ options })}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
