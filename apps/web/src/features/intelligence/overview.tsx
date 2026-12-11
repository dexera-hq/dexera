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
  ArrowRight01Icon,
  DragDropVerticalIcon,
  MoreHorizontalIcon,
  PlusSignIcon,
  ResizeFieldRectangleIcon,
} from "@hugeicons/core-free-icons";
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
import { Button } from "@/components/arc/button/button";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { REDUCED_MOTION, useMedia } from "@/lib/use-media";
import styles from "./layout.module.css";
import {
  DEFAULT_LAYOUT,
  type IntelligenceLayout,
  isDefaultLayout,
  type LayoutAction,
  MODULE_SIZES,
  type ModuleId,
  type ModuleSize,
  SIZE_SPAN,
  shownModules,
  sizeOf,
} from "./layout-model";
import { inPage } from "./section-nav";
import { type Place, placeHref, SECTION_ICONS, SECTION_LABELS } from "./sections";

/** Pointers that can drag and resize precisely; a touch screen moves cards through their menus. */
const FINE_POINTER = "(hover: hover) and (pointer: fine)";

export const SIZE_LABELS = {
  small: "Small",
  wide: "Wide",
  tall: "Tall",
  large: "Large",
} satisfies Record<ModuleSize, string>;

/** How long after a drop a click on the card's title is the drop's, not a click to open it. */
const DROP_CLICK_MS = 300;

const INSTRUCTIONS =
  "To move a module, press Space or Enter on its handle. Use the arrow keys to move it, Space or Enter to drop it, or Escape to cancel.";

/** "News, position 2 of 6". */
const positionText = (order: readonly ModuleId[], id: UniqueIdentifier) =>
  `position ${order.indexOf(id as ModuleId) + 1} of ${order.length}`;

const labelOf = (id: UniqueIdentifier) => SECTION_LABELS[id as ModuleId];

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

  const onDragStart = ({ active }: DragStartEvent) => {
    setDragged(active.id as ModuleId);
    setPreview(committed);
  };
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || active.id === over.id) return;
    setPreview((current) => {
      const list = [...(current ?? committed)];
      const from = list.indexOf(active.id as ModuleId);
      const to = list.indexOf(over.id as ModuleId);
      if (from < 0 || to < 0) return current;
      list.splice(to, 0, ...list.splice(from, 1));
      return list;
    });
  };
  const onDragEnd = ({ active }: DragEndEvent) => {
    const id = active.id as ModuleId;
    const final = orderRef.current;
    const at = final.indexOf(id);
    // The module takes the place of the one that was at its new position.
    if (at >= 0 && at !== committed.indexOf(id)) {
      const target = committed[at];
      if (target) dispatch({ type: "move", id, over: target });
    }
    setPreview(null);
    setDragged(null);
    droppedAt.current = performance.now();
  };
  const onDragCancel = () => {
    setPreview(null);
    setDragged(null);
  };

  const step = (id: ModuleId, by: -1 | 1) => {
    const at = committed.indexOf(id);
    const next = at + by;
    if (next < 0 || next >= committed.length) return;
    dispatch({ type: "step", id, by });
    say(`${SECTION_LABELS[id]} moved to position ${next + 1} of ${committed.length}.`);
  };
  const resize = (id: ModuleId, size: ModuleSize) => {
    dispatch({ type: "resize", id, size });
    say(`${SECTION_LABELS[id]} is ${SIZE_LABELS[size].toLowerCase()}.`);
  };
  const hide = (id: ModuleId) => {
    dispatch({ type: "hide", id });
    say(`${SECTION_LABELS[id]} hidden. The last card adds it back.`);
    setFocus("add");
  };
  const add = (id: ModuleId) => {
    dispatch({ type: "add", id });
    say(`${SECTION_LABELS[id]} added.`);
    setFocus(id);
  };
  const reset = () => {
    dispatch({ type: "reset" });
    say("Layout reset.");
  };
  const hidden = known.modules.filter((slot) => slot.hidden).map((slot) => slot.id);
  const custom = !isDefaultLayout(known);

  // Layout changes ease cards into their new places, unless motion is reduced.
  const animateLayoutChanges: AnimateLayoutChanges = () => !reduced;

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
        {/* The grid reflows as the preview changes, so the strategy moves nothing itself. */}
        <SortableContext items={order} strategy={() => null}>
          <div ref={grid} className={styles.grid} data-pending={layout === null || undefined}>
            {order.map((id, index) => (
              <ModuleCard
                key={id}
                id={id}
                size={sizeOfModule(id)}
                href={placeHref({ ...place, section: id }) as Route}
                direct={precise}
                first={index === 0}
                last={index === order.length - 1}
                dragging={dragged === id}
                animateLayoutChanges={animateLayoutChanges}
                onOpen={() => {
                  // Letting go of a card dragged by its title is not a click on it.
                  if (performance.now() - droppedAt.current > DROP_CLICK_MS) onOpen(id);
                }}
                onStep={(by) => step(id, by)}
                onResize={(size) => resize(id, size)}
                onPreviewSize={(size) => setResizing(size ? { id, size } : null)}
                onHide={() => hide(id)}
                onReset={custom ? reset : undefined}
              >
                {renderModule(id, sizeOfModule(id))}
              </ModuleCard>
            ))}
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

/** The last card, while a module is hidden: a button a hidden module to add it back, and Reset
 *  when the layout is not the default. */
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
  return (
    <section
      className={styles.addCard}
      data-add=""
      data-columns={alone ? 2 : 1}
      aria-labelledby={titleId}
    >
      <h2 id={titleId} className={styles.addTitle}>
        <span className={styles.addMark} aria-hidden="true">
          <Icon icon={PlusSignIcon} size={16} />
        </span>
        {alone ? "Every module is hidden" : "Add a module"}
      </h2>
      <ul className={styles.addList}>
        {hidden.map((id) => (
          <li key={id}>
            <button
              type="button"
              className={styles.addOption}
              aria-label={`Add ${SECTION_LABELS[id]}`}
              onClick={() => onAdd(id)}
            >
              <Icon icon={SECTION_ICONS[id]} size={16} />
              {SECTION_LABELS[id]}
            </button>
          </li>
        ))}
      </ul>
      {onReset ? (
        <Button type="button" variant="ghost" size="sm" className={styles.reset} onClick={onReset}>
          Reset layout
        </Button>
      ) : null}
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
  animateLayoutChanges,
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
  animateLayoutChanges: AnimateLayoutChanges;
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
  return (
    <article
      ref={setNodeRef}
      className={styles.card}
      data-module={id}
      data-size={size}
      data-columns={span.columns}
      data-rows={span.rows}
      data-dragging={dragging || undefined}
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
              if (!inPage(event)) return;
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
            trigger={
              <button type="button" className={styles.handle} aria-label={`${label} options`}>
                <Icon icon={MoreHorizontalIcon} size={16} />
              </button>
            }
            items={[
              { label: "Move earlier", disabled: first, onSelect: () => onStep(-1) },
              { label: "Move later", disabled: last, onSelect: () => onStep(1) },
              ...MODULE_SIZES.map((option, index) => ({
                label: SIZE_LABELS[option],
                checked: option === size,
                separatorBefore: index === 0,
                onSelect: () => onResize(option),
              })),
              { label: "Hide", separatorBefore: true, onSelect: onHide },
              { label: "Reset layout", disabled: !onReset, onSelect: () => onReset?.() },
            ]}
          />
        </div>
      </header>
      <div className={styles.cardBody} data-fit="">
        {children}
      </div>
      {direct ? (
        <ResizeGrip label={label} size={size} onResize={onResize} onPreview={onPreviewSize} />
      ) : null}
    </article>
  );
}

/** The grid's measures, read as a resize starts. */
function gridMeasures(card: HTMLElement) {
  const grid = card.parentElement;
  if (!grid) return null;
  const style = getComputedStyle(grid);
  const tracks = style.gridTemplateColumns.split(" ").filter(Boolean);
  return {
    columns: tracks.length,
    column: Number.parseFloat(tracks[0] ?? "0"),
    row: Number.parseFloat(style.gridAutoRows),
    columnGap: Number.parseFloat(style.columnGap) || 0,
    rowGap: Number.parseFloat(style.rowGap) || 0,
  };
}

/** The card's corner: dragging it snaps the card to the nearest size, shown as it goes and kept on
 *  release; Escape puts it back. The arrow keys make it wider, narrower, taller or shorter. */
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
    x: number;
    y: number;
    width: number;
    height: number;
    measures: NonNullable<ReturnType<typeof gridMeasures>>;
    /** The size as the drag began, and the one it shows now. */
    from: ModuleSize;
    size: ModuleSize;
  } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const card = event.currentTarget.closest<HTMLElement>("[data-module]");
    const measures = card && gridMeasures(card);
    if (!card || !measures) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = card.getBoundingClientRect();
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      width: rect.width,
      height: rect.height,
      measures,
      from: size,
      size,
    };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start) return;
    const { measures } = start;
    const columns = Math.round(
      (start.width + event.clientX - start.x + measures.columnGap) /
        (measures.column + measures.columnGap),
    );
    const rows = Math.round(
      (start.height + event.clientY - start.y + measures.rowGap) / (measures.row + measures.rowGap),
    );
    const next = sizeOf(Math.min(columns, measures.columns), rows);
    if (next !== start.size) {
      start.size = next;
      onPreview(next);
    }
  };
  const end = (keep: boolean) => {
    const start = drag.current;
    drag.current = null;
    onPreview(null);
    // The size shown while dragging is a preview: compare with the one the drag began at.
    if (keep && start && start.size !== start.from) onResize(start.size);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (drag.current) {
      if (event.key === "Escape") end(false);
      return;
    }
    const span = SIZE_SPAN[size];
    const change = {
      ArrowRight: [2, span.rows],
      ArrowLeft: [1, span.rows],
      ArrowDown: [span.columns, 2],
      ArrowUp: [span.columns, 1],
    }[event.key];
    if (!change) return;
    event.preventDefault();
    const next = sizeOf(change[0]!, change[1]!);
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
      onLostPointerCapture={() => {
        if (drag.current) end(true);
      }}
      onKeyDown={onKeyDown}
    >
      <Icon icon={ResizeFieldRectangleIcon} size={14} />
    </button>
  );
}
