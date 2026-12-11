"use client";

import {
  type Announcements,
  closestCenter,
  DndContext,
  type DragEndEvent,
  type DragOverEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  type UniqueIdentifier,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  type AnimateLayoutChanges,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown02Icon,
  ArrowReloadHorizontalIcon,
  ArrowRight01Icon,
  ArrowUp02Icon,
  ArrowUpRight01Icon,
  DragDropVerticalIcon,
  MoreHorizontalIcon,
  PlusSignIcon,
  ResizeFieldRectangleIcon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import type { HugeiconsIconProps } from "@hugeicons/react";
import type { Route } from "next";
import Link from "next/link";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { isPlainClick } from "@/lib/plain-click";
import { REDUCED_MOTION, useMedia } from "@/lib/use-media";
import { across, cellsIn, type GridMeasures, gridMeasures } from "./grid";
import styles from "./layout.module.css";
import {
  type Axis,
  DEFAULT_LAYOUT,
  hiddenModules,
  type IntelligenceLayout,
  isDefaultLayout,
  isModuleId,
  type LayoutAction,
  MOST_SPAN,
  type ModuleId,
  type ModuleSize,
  moved,
  resized,
  SIZE_LABELS,
  SIZE_SPAN,
  type Span,
  shownModules,
  sizeOf,
  toggled,
} from "./layout-model";
import { type Place, placeHref, SECTION_ICONS, SECTION_LABELS } from "./sections";
import { FLIP_KEY, HELD, useFlip } from "./use-flip";

/** Pointers that can drag and resize precisely; a touch screen moves cards through their menus. */
const FINE_POINTER = "(hover: hover) and (pointer: fine)";

/** How long after a drop a click on the card's title is the drop's, not a click to open it. */
const DROP_CLICK_MS = 300;

const INSTRUCTIONS =
  "To move a module, press Space or Enter on its handle. Use the arrow keys to move it, Space or Enter to drop it, or Escape to cancel.";

/** "position 2 of 6". */
const positionText = (order: readonly ModuleId[], id: UniqueIdentifier) =>
  `position ${isModuleId(id) ? order.indexOf(id) + 1 : 0} of ${order.length}`;

const labelOf = (id: UniqueIdentifier) => (isModuleId(id) ? SECTION_LABELS[id] : String(id));

/** A menu item's icon. */
const menuIcon = (icon: HugeiconsIconProps["icon"]) => <Icon icon={icon} size={16} />;

/** The glide wraps every layout change, so the sortable list animates none itself. */
const animateLayoutChanges: AnimateLayoutChanges = () => false;

/** The grid reflows as the preview changes, so the sortable strategy moves nothing itself. */
const noStrategy = () => null;

/** The overview: a card per module shown, in the reader's order and sizes, and a last card that
 *  adds hidden modules back. With a mouse, a card moves by its header and resizes by its corner,
 *  snapping to the grid. On any screen, its menu moves, resizes and hides it. */
export function Overview({
  layout,
  dispatch,
  place,
  onOpen,
  renderModule,
}: {
  /** Null until this browser's layout is read. */
  layout: IntelligenceLayout | null;
  dispatch: (action: LayoutAction) => void;
  place: Place;
  onOpen: (id: ModuleId) => void;
  renderModule: (id: ModuleId, size: ModuleSize) => ReactNode;
}) {
  const known = layout ?? DEFAULT_LAYOUT;
  const dndId = useId();
  const precise = useMedia(FINE_POINTER, true);
  const reduced = useMedia(REDUCED_MOTION, false);
  const [message, setMessage] = useState("");
  const say = useCallback((text: string) => {
    // A repeated message is read again: the region changes either way.
    setMessage((was) => (was === text ? `${text} ` : text));
  }, []);

  const shown = shownModules(known);
  const committed = useMemo(() => shown.map((slot) => slot.id), [shown]);
  // While a card is dragged the grid shows where it would land, without saving each step.
  const [preview, setPreview] = useState<ModuleId[] | null>(null);
  const [dragged, setDragged] = useState<ModuleId | null>(null);
  const [resizing, setResizing] = useState<{ id: ModuleId; size: ModuleSize } | null>(null);
  const order = preview ?? committed;
  const orderRef = useRef(order);
  orderRef.current = order;
  const sizes = new Map(shown.map((slot) => [slot.id, slot.size]));
  const sizeOfModule = (id: ModuleId) =>
    resizing?.id === id ? resizing.size : (sizes.get(id) ?? "small");

  // A module just added or hidden: focus follows it to its card, or to the card that adds it back.
  const [focus, setFocus] = useState<ModuleId | "add" | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const target =
      focus === "add"
        ? grid.current?.querySelector<HTMLElement>("[data-add] button")
        : grid.current?.querySelector<HTMLElement>(`[data-module="${focus}"] h2 a`);
    target?.focus();
    setFocus(null);
  }, [focus]);
  const droppedAt = useRef(0);
  // Cards glide to their new places on every change, unless motion is reduced.
  const glide = useFlip(grid, reduced);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${labelOf(active.id)}, ${positionText(orderRef.current, active.id)}.`,
    // Over its own place at the start says nothing: the pick up was just announced.
    onDragOver: ({ active, over }) =>
      over && over.id !== active.id
        ? `${labelOf(active.id)} is now in ${positionText(orderRef.current, active.id)}.`
        : undefined,
    onDragEnd: ({ active }) =>
      `${labelOf(active.id)} dropped in ${positionText(orderRef.current, active.id)}.`,
    onDragCancel: ({ active }) =>
      `Moving cancelled. ${labelOf(active.id)} is back in ${positionText(committed, active.id)}.`,
  };

  const settle = () => {
    setPreview(null);
    setDragged(null);
  };
  const onDragStart = ({ active }: DragStartEvent) => {
    if (!isModuleId(active.id)) return;
    setDragged(active.id);
    setPreview(committed);
  };
  const onDragOver = ({ active, over }: DragOverEvent) => {
    const id = active.id;
    const target = over?.id;
    if (!isModuleId(id) || !isModuleId(target) || id === target) return;
    glide();
    setPreview((current) => {
      const list = current ?? committed;
      const from = list.indexOf(id);
      const to = list.indexOf(target);
      return from < 0 || to < 0 ? current : moved(list, from, to);
    });
  };
  const onDragEnd = ({ active }: DragEndEvent) => {
    const id = active.id;
    // The module takes the place of the one that was at its new position.
    const target = isModuleId(id) ? committed[orderRef.current.indexOf(id)] : undefined;
    if (isModuleId(id) && target && target !== id) dispatch({ type: "move", id, over: target });
    settle();
    droppedAt.current = performance.now();
  };
  const onDragCancel = () => {
    glide();
    settle();
  };

  const step = (id: ModuleId, by: -1 | 1) => {
    const at = committed.indexOf(id);
    const next = at + by;
    if (next < 0 || next >= committed.length) return;
    glide();
    dispatch({ type: "step", id, by });
    say(`${SECTION_LABELS[id]} moved to position ${next + 1} of ${committed.length}.`);
  };
  const resize = (id: ModuleId, size: ModuleSize) => {
    glide();
    dispatch({ type: "resize", id, size });
    say(`${SECTION_LABELS[id]} is ${SIZE_LABELS[size].toLowerCase()}.`);
  };
  const hide = (id: ModuleId) => {
    glide();
    dispatch({ type: "hide", id });
    say(`${SECTION_LABELS[id]} hidden. The last card adds it back.`);
    setFocus("add");
  };
  const add = (id: ModuleId) => {
    glide();
    dispatch({ type: "add", id });
    say(`${SECTION_LABELS[id]} added.`);
    setFocus(id);
  };
  const reset = () => {
    glide();
    dispatch({ type: "reset" });
    say("Layout reset.");
  };
  const hidden = hiddenModules(known);
  const custom = !isDefaultLayout(known);

  return (
    <section className={styles.overview} aria-label="Overview">
      <p className={styles.live} role="status" aria-live="polite">
        {message}
      </p>
      <DndContext
        // A stable id, so the server's instructions match the browser's.
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{ announcements, screenReaderInstructions: { draggable: INSTRUCTIONS } }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
      >
        <SortableContext items={order} strategy={noStrategy}>
          <div ref={grid} className={styles.grid} data-pending={layout === null || undefined}>
            {order.map((id, index) => {
              const size = sizeOfModule(id);
              return (
                <ModuleCard
                  key={id}
                  id={id}
                  size={size}
                  href={placeHref({ ...place, section: id })}
                  direct={precise}
                  first={index === 0}
                  last={index === order.length - 1}
                  dragging={dragged === id}
                  onOpen={() => {
                    // Letting go of a card dragged by its title is not a click on it.
                    if (performance.now() - droppedAt.current > DROP_CLICK_MS) onOpen(id);
                  }}
                  onStep={(by) => step(id, by)}
                  onResize={(size) => resize(id, size)}
                  onPreviewSize={(size) => {
                    glide();
                    setResizing(size ? { id, size } : null);
                  }}
                  onHide={() => hide(id)}
                  onReset={custom ? reset : undefined}
                >
                  {renderModule(id, size)}
                </ModuleCard>
              );
            })}
            {hidden.length > 0 ? (
              <AddCard
                hidden={hidden}
                alone={shown.length === 0}
                onAdd={add}
                onReset={custom ? reset : undefined}
              />
            ) : null}
          </div>
        </SortableContext>
        <DragOverlay dropAnimation={reduced ? null : undefined}>
          {dragged ? (
            <div className={styles.lifted} data-size={sizes.get(dragged)}>
              <span className={styles.cardTitle}>
                <Icon icon={SECTION_ICONS[dragged]} size={16} />
                {SECTION_LABELS[dragged]}
              </span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </section>
  );
}

/** The last card, while a module is hidden: an empty cell with a plus, showing the hidden modules'
 *  marks. It opens a menu of them, and Reset when the layout is not the default. */
function AddCard({
  hidden,
  alone,
  onAdd,
  onReset,
}: {
  hidden: readonly ModuleId[];
  /** Every module is hidden: the card stands in for the whole overview. */
  alone: boolean;
  onAdd: (id: ModuleId) => void;
  onReset?: (() => void) | undefined;
}) {
  const titleId = useId();
  const title = alone ? "Every module is hidden" : "Add a module";
  return (
    <section
      className={styles.addCard}
      data-add=""
      data-columns={alone ? 2 : 1}
      {...{ [FLIP_KEY]: "add" }}
      aria-labelledby={titleId}
    >
      <h2 id={titleId} className={styles.hiddenTitle}>
        {title}
      </h2>
      <DropdownMenu
        label="Add a module"
        align="center"
        trigger={
          <button type="button" className={styles.addButton}>
            <span className={styles.addMark} aria-hidden="true">
              <Icon icon={PlusSignIcon} size={18} />
            </span>
            <span className={styles.addText}>{alone ? title : "Add module"}</span>
            <span className={styles.addMarks} aria-hidden="true">
              {hidden.map((id) => (
                <span key={id} className={styles.addHidden}>
                  <Icon icon={SECTION_ICONS[id]} size={14} />
                </span>
              ))}
            </span>
          </button>
        }
        items={[
          ...hidden.map((id) => ({
            label: SECTION_LABELS[id],
            icon: menuIcon(SECTION_ICONS[id]),
            onSelect: () => onAdd(id),
          })),
          ...(onReset
            ? [
                {
                  label: "Reset layout",
                  icon: menuIcon(ArrowReloadHorizontalIcon),
                  separatorBefore: true,
                  onSelect: onReset,
                },
              ]
            : []),
        ]}
      />
    </section>
  );
}

/** One module's card: its name leading to its full view, a header and a corner to move and resize
 *  it with a mouse, and a menu that does both on any screen. The handle is the header's keyboard
 *  stand in. */
function ModuleCard({
  id,
  size,
  href,
  direct,
  first,
  last,
  dragging,
  onOpen,
  onStep,
  onResize,
  onPreviewSize,
  onHide,
  onReset,
  children,
}: {
  id: ModuleId;
  size: ModuleSize;
  href: Route;
  /** A precise pointer: drag and resize directly. */
  direct: boolean;
  first: boolean;
  last: boolean;
  dragging: boolean;
  onOpen: () => void;
  onStep: (by: -1 | 1) => void;
  onResize: (size: ModuleSize) => void;
  onPreviewSize: (size: ModuleSize | null) => void;
  onHide: () => void;
  /** Absent while the layout is the default. */
  onReset?: (() => void) | undefined;
  children: ReactNode;
}) {
  const titleId = useId();
  const label = SECTION_LABELS[id];
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition } =
    useSortable({ id, animateLayoutChanges, disabled: !direct });
  const span = SIZE_SPAN[size];
  const resizeItem = (axis: Axis, grow: string, shrink: string) => ({
    label: span[axis] === 2 ? shrink : grow,
    icon: menuIcon(ResizeFieldRectangleIcon),
    onSelect: () => onResize(toggled(size, axis)),
  });
  const cardRef = useRef<HTMLElement | null>(null);
  // A grid of one column has no width to choose: read as the menu opens.
  const [columns, setColumns] = useState(1);
  return (
    <article
      ref={(node) => {
        setNodeRef(node);
        cardRef.current = node;
      }}
      className={styles.card}
      data-module={id}
      data-size={size}
      data-columns={span.columns}
      data-rows={span.rows}
      data-dragging={dragging || undefined}
      {...{ [FLIP_KEY]: id }}
      aria-labelledby={titleId}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <header
        className={styles.cardHead}
        data-grab={direct || undefined}
        onPointerDown={(event) => {
          // The header moves the card, except from its menu.
          if ((event.target as Element).closest("[aria-haspopup]")) return;
          listeners?.onPointerDown?.(event);
        }}
      >
        <h2 className={styles.cardHeading} id={titleId}>
          <Link
            href={href}
            prefetch={false}
            draggable={false}
            className={styles.cardTitle}
            onClick={(event) => {
              if (!isPlainClick(event)) return;
              event.preventDefault();
              onOpen();
            }}
          >
            <Icon icon={SECTION_ICONS[id]} size={16} />
            {label}
            <Icon icon={ArrowRight01Icon} size={14} className={styles.cardGo} />
          </Link>
        </h2>
        <div className={styles.cardTools}>
          {direct ? (
            <Tooltip content="Drag to move" appearance="compact">
              <button
                ref={setActivatorNodeRef}
                type="button"
                className={styles.handle}
                {...attributes}
                onKeyDown={(event) => listeners?.onKeyDown?.(event)}
                aria-label={`Move ${label}`}
              >
                <Icon icon={DragDropVerticalIcon} size={16} />
              </button>
            </Tooltip>
          ) : null}
          <DropdownMenu
            label={`${label} options`}
            align="end"
            onOpenChange={(open) => {
              const grid = open ? cardRef.current?.parentElement : null;
              if (grid) setColumns(gridMeasures(grid).columns);
            }}
            trigger={
              <button type="button" className={styles.handle} aria-label={`${label} options`}>
                <Icon icon={MoreHorizontalIcon} size={16} />
              </button>
            }
            items={[
              {
                label: "Open",
                icon: menuIcon(ArrowUpRight01Icon),
                onSelect: onOpen,
              },
              // A mouse moves and resizes the card itself. A touch screen does it here.
              ...(direct
                ? []
                : [
                    {
                      label: "Move up",
                      icon: menuIcon(ArrowUp02Icon),
                      disabled: first,
                      onSelect: () => onStep(-1),
                    },
                    {
                      label: "Move down",
                      icon: menuIcon(ArrowDown02Icon),
                      disabled: last,
                      onSelect: () => onStep(1),
                    },
                    ...(columns > 1 ? [resizeItem("columns", "Make wider", "Make narrower")] : []),
                    resizeItem("rows", "Make taller", "Make shorter"),
                  ]),
              {
                label: "Hide",
                icon: menuIcon(ViewOffSlashIcon),
                separatorBefore: true,
                onSelect: onHide,
              },
              {
                label: "Reset layout",
                icon: menuIcon(ArrowReloadHorizontalIcon),
                disabled: !onReset,
                onSelect: () => onReset?.(),
              },
            ]}
          />
        </div>
      </header>
      <div className={styles.cardBody} data-fit="">
        {children}
      </div>
      <span className={styles.snap} aria-hidden="true" />
      {direct ? (
        <ResizeGrip label={label} size={size} onResize={onResize} onPreview={onPreviewSize} />
      ) : null}
    </article>
  );
}

/** Past its smallest or largest size a card stretches on a little, then holds. */
const STRETCH = 0.15;
const yielding = (value: number, min: number, max: number) =>
  value < min ? min - (min - value) * STRETCH : value > max ? max + (value - max) * STRETCH : value;

/** What each arrow key on the grip makes of the card. */
const KEY_SPANS: Partial<Record<string, Partial<Span>>> = {
  ArrowRight: { columns: 2 },
  ArrowLeft: { columns: 1 },
  ArrowDown: { rows: 2 },
  ArrowUp: { rows: 1 },
};

/** The card's corner: dragging it shapes the card freely under the pointer while an outline shows
 *  the size it will snap to, and the other cards make room. On release the card settles into that
 *  size and it is kept, and Escape puts it back. The arrow keys make it wider, narrower, taller or
 *  shorter. */
function ResizeGrip({
  label,
  size,
  onResize,
  onPreview,
}: {
  label: string;
  size: ModuleSize;
  onResize: (size: ModuleSize) => void;
  onPreview: (size: ModuleSize | null) => void;
}) {
  const drag = useRef<{
    card: HTMLElement;
    x: number;
    y: number;
    width: number;
    height: number;
    measures: GridMeasures;
    /** The size as the drag began, and the one it snaps to now. */
    from: ModuleSize;
    size: ModuleSize;
  } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const card = event.currentTarget.closest<HTMLElement>("[data-module]");
    const grid = card?.parentElement;
    if (!card || !grid) return;
    const measures = gridMeasures(grid);
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = card.getBoundingClientRect();
    drag.current = {
      card,
      x: event.clientX,
      y: event.clientY,
      width: rect.width,
      height: rect.height,
      measures,
      from: size,
      size,
    };
    card.style.setProperty("--snap-width", `${rect.width}px`);
    card.style.setProperty("--snap-height", `${rect.height}px`);
    card.setAttribute(HELD, "");
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start) return;
    const { card, measures } = start;
    const { column, row, columnGap, rowGap } = measures;
    const most = Math.min(MOST_SPAN, measures.columns);
    const width = yielding(
      start.width + event.clientX - start.x,
      column,
      across(most, column, columnGap),
    );
    const height = yielding(
      start.height + event.clientY - start.y,
      row,
      across(MOST_SPAN, row, rowGap),
    );
    card.style.width = `${width}px`;
    card.style.height = `${height}px`;
    const columns = cellsIn(width, column, columnGap, most);
    const rows = cellsIn(height, row, rowGap, MOST_SPAN);
    card.style.setProperty("--snap-width", `${across(columns, column, columnGap)}px`);
    card.style.setProperty("--snap-height", `${across(rows, row, rowGap)}px`);
    const next = sizeOf(columns, rows);
    if (next !== start.size) {
      start.size = next;
      onPreview(next);
    }
  };
  const end = (keep: boolean) => {
    const start = drag.current;
    drag.current = null;
    if (!start) return;
    // The card settles from where the pointer left it into its cell.
    start.card.removeAttribute(HELD);
    onPreview(null);
    // The size shown while dragging is a preview: compare with the one the drag began at.
    if (keep && start.size !== start.from) onResize(start.size);
    start.card.style.removeProperty("width");
    start.card.style.removeProperty("height");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (drag.current) {
      if (event.key === "Escape") end(false);
      return;
    }
    const change = KEY_SPANS[event.key];
    if (!change) return;
    event.preventDefault();
    const next = resized(size, change);
    if (next !== size) onResize(next);
  };

  return (
    <button
      type="button"
      className={styles.grip}
      aria-label={`Resize ${label}, ${SIZE_LABELS[size].toLowerCase()}. Arrow keys change its size.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      onLostPointerCapture={() => end(true)}
      onKeyDown={onKeyDown}
    >
      <Icon icon={ResizeFieldRectangleIcon} size={14} />
    </button>
  );
}
