"use client";

import {
  ArrowRight01Icon,
  Cursor01Icon,
  Delete02Icon,
  MagnetIcon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { useMemo, useRef } from "react";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import {
  FloatingButtonGroup,
  type FloatingButtonGroupItem,
} from "@/components/arc/floating-button-group/floating-button-group";
import { Icon } from "@/components/icon/icon";
import { UNDO_KEY, useShortcut } from "@/lib/shortcut";
import styles from "./chart.module.css";
import { type ChartRegistry, type DrawingCategory, drawingCategories } from "./registry";
import { drawingsFull, MAX_DRAWINGS } from "./settings";
import { type ChartSettings, type ChartTool, CURSOR, type Drawing } from "./types";
import { visibilityAction, visibilityIcon } from "./visibility";

/** What the toolbox's buttons do. */
export type ToolboxActions = {
  /** Picks a tool, or puts it down when it is the one picked. */
  pick: (tool: ChartTool) => void;
  /** Picks a tool from its category's menu, which makes it the category's button. */
  pickInCategory: (category: string, type: string) => void;
  setMagnet: (magnet: boolean) => void;
  setDrawingsHidden: (hidden: boolean) => void;
  undo: () => void;
  clearDrawings: () => void;
  /** Gives the plot focus, for its keys. */
  focusPlot: () => void;
};

/**
 * The column of drawing tools beside the chart: the cursor, one button per drawing tool category,
 * then the magnet and what acts on every drawing (hide or show, undo, remove).
 */
export function Toolbox({
  registry,
  settings,
  tool,
  drawings,
  canUndo,
  actions,
}: {
  registry: ChartRegistry;
  settings: Pick<ChartSettings, "magnet" | "categoryTools">;
  tool: ChartTool;
  drawings: readonly Drawing[];
  canUndo: boolean;
  actions: ToolboxActions;
}) {
  const categories = useMemo(() => drawingCategories(registry), [registry]);
  // Set when a tool is picked from a category's menu, so focus goes to the plot, not the arrow.
  const pickedFromMenu = useRef(false);

  const full = drawingsFull(drawings);

  // A category's button shows the tool picked from it last, and its arrow opens the others.
  const categoryItem = ({ name, tools }: DrawingCategory): FloatingButtonGroupItem => {
    const shown = tools.find((item) => item.type === settings.categoryTools[name]) ?? tools[0];
    const menu = `${name} tools`;
    return {
      id: `category:${name}`,
      label: full ? `${shown.name}: up to ${MAX_DRAWINGS} drawings` : shown.name,
      icon: <Icon icon={shown.icon} />,
      pressed: tool === shown.type,
      disabled: full,
      onSelect: () => actions.pick(shown.type),
      adornment: !full && tools.length > 1 && (
        <DropdownMenu
          label={menu}
          side="right"
          align="start"
          trigger={
            <button type="button" className={styles.flyout} aria-label={menu}>
              <Icon icon={ArrowRight01Icon} size={10} strokeWidth={2.25} />
            </button>
          }
          // One choice: the tool the category's button shows.
          value={shown.type}
          items={tools.map((item) => ({
            label: item.name,
            value: item.type,
            icon: <Icon icon={item.icon} />,
            onSelect: () => {
              pickedFromMenu.current = true;
              actions.pickInCategory(name, item.type);
            },
          }))}
          onCloseAutoFocus={(event) => {
            if (!pickedFromMenu.current) return;
            pickedFromMenu.current = false;
            event.preventDefault();
            actions.focusPlot();
          }}
        />
      ),
    };
  };

  const hasDrawings = drawings.length > 0;
  const someHidden = drawings.some((item) => item.hidden);
  const undoShortcut = useShortcut(UNDO_KEY);
  const items: FloatingButtonGroupItem[] = [
    {
      id: CURSOR,
      label: "Cursor",
      icon: <Icon icon={Cursor01Icon} />,
      pressed: tool === CURSOR,
      shortcut: "Esc",
      onSelect: () => actions.pick(CURSOR),
    },
    ...categories.map(categoryItem),
    { type: "separator" },
    {
      id: "magnet",
      // A mode: the label stays, and the pressed state says whether it is on.
      label: "Magnet",
      icon: <Icon icon={MagnetIcon} />,
      pressed: settings.magnet,
      onSelect: () => actions.setMagnet(!settings.magnet),
    },
    // An action, as in the legend: the label says what it does next.
    {
      id: "visibility",
      label: `${visibilityAction(someHidden)} drawings`,
      icon: <Icon icon={visibilityIcon(someHidden)} />,
      disabled: !hasDrawings,
      onSelect: () => actions.setDrawingsHidden(!someHidden),
    },
    {
      id: "undo",
      label: "Undo drawing",
      icon: <Icon icon={Undo02Icon} />,
      shortcut: undoShortcut,
      disabled: !canUndo,
      onSelect: actions.undo,
    },
    {
      id: "remove",
      label: "Remove all drawings",
      icon: <Icon icon={Delete02Icon} />,
      disabled: !hasDrawings,
      onSelect: actions.clearDrawings,
    },
  ];

  return (
    <FloatingButtonGroup
      className={styles.toolbox}
      label="Drawing tools"
      items={items}
      orientation="vertical"
      size="sm"
      iconOnly
    />
  );
}
