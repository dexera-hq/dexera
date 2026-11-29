"use client";

import type { Transition, ValueAnimationTransition, Variants } from "motion/react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Loading, SampleCircle, SampleRows } from "@/components/loading/loading";
import { isShortcut, SEARCH_KEY } from "@/lib/shortcut";
// Dexera: Hugeicons replace lucide-react (see UI-SOURCES.md).
import { Command as CommandIcon, Search, X } from "../lib/icons";
import { motionTokens } from "../lib/motion-tokens";
import { ScrollArea } from "../scroll-area/scroll-area";
import { Tooltip } from "../tooltip/tooltip";
import styles from "./command-palette.module.css";
import { rankItems } from "./rank";

export interface CommandItem {
  id: string;
  label: string;
  description?: string;
  group?: string;
  /** Dexera: read only, so a caller passes a constant list without copying it. */
  keywords?: readonly string[];
  icon?: ReactNode;
  /** Dexera: content at the row's end, such as a market's type. */
  trailing?: ReactNode;
  /** Dexera: a control at the row's end, such as a delete button. It sits beside the row's option, not inside it, so pressing it does not choose the row. */
  action?: ReactNode;
}
export interface CommandPaletteProps {
  items: CommandItem[];
  placeholder?: string;
  onSelect?: (item: CommandItem) => void;
  onClose?: () => void;
  label?: string;
  /** Focus the search field on mount, for a palette that opens on demand. */
  autoFocus?: boolean;
  /** Dexera: orders the results of a search, lowest first (`rankItems`); ties keep their order. */
  rank?: (item: CommandItem, query: string) => number;
  /** Dexera: controls under the search row that narrow `items`, such as filter chips. */
  filters?: ReactNode;
  /** Dexera: accessible name of the results list. */
  resultsLabel?: string;
  /** Dexera: set while the items load; with none yet, skeleton rows take their place. */
  loadingLabel?: string;
  /** Dexera: copy for the empty state. */
  emptyTitle?: string;
  emptyDescription?: string;
  /** Dexera: false for a palette that closes on select, so it leaves showing what was picked rather than the cleared list. */
  resetOnSelect?: boolean;
  /** Dexera: sizing hooks (`--command-row-height`, `--command-icon-size`, `--command-label-width`, `--command-results-height`) are read from this class. */
  className?: string;
}

const enter: Transition = {
  duration: motionTokens.duration.standard,
  ease: [...motionTokens.ease.enter],
};
const leave: Transition = {
  duration: motionTokens.duration.instant,
  ease: [...motionTokens.ease.standard],
};
const GLIDE_ROWS = 6;
/** Rows fade out while the rest glide into their place; when the list snaps they leave at once so nothing overlaps the new rows. */
const rowExit: Variants = {
  exit: (glide: boolean) => ({ opacity: 0, transition: glide ? leave : { duration: 0 } }),
};

/** Dexera: a description its row cuts short shows in full in a tooltip on hover. */
function Description({ text }: { text: string }) {
  // A state ref, so the observer follows the node when the tooltip's wrapper remounts it.
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    if (!node || !text) return;
    const observer = new ResizeObserver(() => setCut(node.scrollWidth > node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, text]);
  const description = <small ref={setNode}>{text}</small>;
  return cut ? <Tooltip content={text}>{description}</Tooltip> : description;
}

export function CommandPalette({
  items,
  placeholder = "Search commands",
  onSelect,
  onClose,
  label = "Command palette",
  autoFocus = false,
  resetOnSelect = true,
  rank,
  filters,
  resultsLabel = "Command results",
  loadingLabel,
  emptyTitle = "No matching actions",
  emptyDescription = "Try a different word or clear the search.",
  className,
}: CommandPaletteProps) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [listHeight, setListHeight] = useState<number | "auto">("auto");
  const reduced = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pointer = useRef(false);
  const lastPointer = useRef({ x: -1, y: -1 });
  const highlightShown = useRef(false);
  const highlightY = useMotionValue(0);
  const highlightHeight = useMotionValue(0);
  const highlightOpacity = useMotionValue(0);
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return items;
    const matches = items.filter((item) =>
      [item.label, item.description, item.group, ...(item.keywords ?? [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(normalized),
    );
    return rank ? rankItems(matches, (item) => rank(item, normalized)) : matches;
  }, [items, query, rank]);
  const groupedItems = useMemo(() => {
    const grouped = new Map<string, Array<{ item: CommandItem; index: number }>>();
    filtered.forEach((item, index) => {
      const group = item.group ?? "Actions";
      const entries = grouped.get(group) ?? [];
      entries.push({ item, index });
      grouped.set(group, entries);
    });
    return [...grouped.entries()];
  }, [filtered]);
  // When every remaining row moves within about a viewport, the list closes its gaps with a glide. A long jump (the first letters typed into a long list) snaps like a search result list instead of streaking rows through the frame; only the frame height morphs.
  const [shift, setShift] = useState({ list: filtered, glide: true });
  if (shift.list !== filtered) {
    const before = new Map(shift.list.map((item, index) => [item.id, index]));
    setShift({
      list: filtered,
      glide: filtered.every(
        (item, index) => Math.abs((before.get(item.id) ?? index) - index) <= GLIDE_ROWS,
      ),
    });
  }
  const glide = shift.glide && !reduced;
  const safeActiveIndex =
    activeIndex === null ? -1 : Math.min(activeIndex, Math.max(filtered.length - 1, 0));
  const activeId = filtered[safeActiveIndex]?.id;

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Dexera: when the row holding focus leaves the results (its action deleted it), focus returns to the search field instead of the page.
  useLayoutEffect(() => {
    const row = document.activeElement?.closest<HTMLElement>("[data-row]");
    if (!row || !listRef.current?.contains(row)) return;
    if (!filtered.some((item) => item.id === row.dataset.row)) inputRef.current?.focus();
  }, [filtered]);

  useEffect(() => {
    // Dexera: the app's search shortcut, bound in one place (`lib/shortcut.ts`), with no hint in the search row.
    const focusShortcut = (event: KeyboardEvent) => {
      if (isShortcut(event, SEARCH_KEY)) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener("keydown", focusShortcut);
    return () => document.removeEventListener("keydown", focusShortcut);
  }, []);

  // The results frame follows the list height, so filtering closes or opens the gap instead of snapping.
  // Dexera: measured on the scroll area's viewport, which caps the list at its scroll height.
  useLayoutEffect(() => {
    const list = scrollRef.current;
    if (!list) return;
    const observer = new ResizeObserver(([entry]) =>
      setListHeight(Math.round(entry?.borderBoxSize?.[0]?.blockSize ?? list.offsetHeight)),
    );
    observer.observe(list);
    return () => observer.disconnect();
  }, []);

  // One highlight follows the active result: a spring for the pointer, a 70ms slide for arrow keys, a fade when it first appears.
  useLayoutEffect(() => {
    const node = activeId ? document.getElementById(`${inputId}-${activeId}`) : null;
    if (!node) {
      highlightShown.current = false;
      animate(highlightOpacity, 0, { duration: reduced ? 0 : 0.1 });
      return;
    }
    const move: ValueAnimationTransition<number> =
      !highlightShown.current || reduced
        ? { duration: 0 }
        : pointer.current
          ? motionTokens.spring.snappy
          : { duration: 0.07, ease: [...motionTokens.ease.enter] };
    // Rows sit inside positioned groups, so their offset is summed up to the list (layout transforms stay out of it).
    let top = 0;
    for (
      let element: HTMLElement | null = node;
      element && element !== listRef.current;
      element = element.offsetParent as HTMLElement | null
    )
      top += element.offsetTop + (element === node ? 0 : element.clientTop);
    animate(highlightY, top, move);
    animate(highlightHeight, node.offsetHeight, move);
    animate(highlightOpacity, 1, { duration: reduced ? 0 : 0.08 });
    highlightShown.current = true;
  }, [activeId, inputId, reduced, highlightY, highlightHeight, highlightOpacity]);

  useEffect(() => {
    if (!activeId) return;
    document.getElementById(`${inputId}-${activeId}`)?.scrollIntoView({ block: "nearest" });
  }, [activeId, inputId]);

  function choose(item: CommandItem) {
    onSelect?.(item);
    if (!resetOnSelect) return;
    setQuery("");
    setActiveIndex(null);
    inputRef.current?.focus();
  }
  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    pointer.current = false;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min((index ?? -1) + 1, Math.max(filtered.length - 1, 0)));
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max((index ?? filtered.length) - 1, 0));
    }
    if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    }
    if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(Math.max(filtered.length - 1, 0));
    }
    // Enter runs the highlighted result; after typing, with nothing highlighted yet, it runs the top match.
    const target = filtered[safeActiveIndex] ?? (query ? filtered[0] : undefined);
    if (event.key === "Enter" && target) {
      event.preventDefault();
      choose(target);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (query) {
        setQuery("");
        setActiveIndex(null);
      } else onClose?.();
    }
  }

  return (
    <motion.div
      className={`${styles.palette} ${className ?? ""}`}
      initial={reduced ? false : { opacity: 0, y: 6, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={
        reduced
          ? { duration: 0 }
          : {
              default: motionTokens.spring.smooth,
              opacity: { duration: motionTokens.duration.fast, ease: [...motionTokens.ease.enter] },
            }
      }
    >
      <div className={styles.searchRow}>
        <span className={styles.searchIcon}>
          <Search width={18} height={18} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <label className={styles.visuallyHidden} htmlFor={inputId}>
          {label}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={`${inputId}-results`}
          aria-activedescendant={activeId ? `${inputId}-${activeId}` : undefined}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(null);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoComplete="off"
        />
        <AnimatePresence mode="popLayout" initial={false}>
          {query ? (
            <motion.button
              key="clear"
              className={styles.clearButton}
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setActiveIndex(null);
                inputRef.current?.focus();
              }}
              initial={
                reduced
                  ? false
                  : { opacity: 0, scale: 0.6, filter: `blur(${motionTokens.blur.subtle}px)` }
              }
              animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
              exit={
                reduced
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      scale: 0.6,
                      filter: `blur(${motionTokens.blur.subtle}px)`,
                      transition: leave,
                    }
              }
              transition={
                reduced
                  ? { duration: 0 }
                  : {
                      default: motionTokens.spring.snappy,
                      opacity: { duration: motionTokens.duration.instant },
                    }
              }
            >
              <X width={15} height={15} aria-hidden="true" />
            </motion.button>
          ) : null}
        </AnimatePresence>
        {onClose ? (
          <button
            className={styles.closeButton}
            type="button"
            aria-label="Close command palette"
            onClick={onClose}
          >
            Esc
          </button>
        ) : null}
      </div>
      {filters ? <div className={styles.filters}>{filters}</div> : null}
      <motion.div
        className={styles.resultsFrame}
        initial={false}
        animate={{ height: listHeight }}
        transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
      >
        {/* Dexera: the list scrolls in Arc's scroll area with the thin overlay bar, as the chat does. */}
        <ScrollArea
          viewportRef={scrollRef}
          layoutScroll
          viewportClassName={styles.resultsViewport}
          fade={0}
          focusable={false}
        >
          <div
            ref={listRef}
            id={`${inputId}-results`}
            className={styles.results}
            role="listbox"
            aria-label={resultsLabel}
          >
            <motion.span
              className={styles.highlight}
              style={{ y: highlightY, height: highlightHeight, opacity: highlightOpacity }}
              aria-hidden="true"
            />
            {/* Results leave before the empty state arrives, so the frame makes one height change instead of two. */}
            <AnimatePresence mode="wait" initial={false}>
              {filtered.length ? (
                <motion.div
                  key="results"
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={
                    reduced
                      ? { opacity: 0, transition: { duration: 0 } }
                      : { opacity: 0, transition: leave }
                  }
                  transition={enter}
                >
                  {/* Filtered-out rows pop out of the flow as they fade, so the rest glide up and the frame starts closing on the same keystroke. */}
                  <AnimatePresence mode="popLayout" initial={false} custom={glide}>
                    {groupedItems.map(([group, entries]) => (
                      <motion.div
                        layout={glide ? "position" : false}
                        className={styles.group}
                        role="group"
                        aria-label={group}
                        key={group}
                        variants={rowExit}
                        initial={reduced ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit="exit"
                        transition={
                          reduced
                            ? { duration: 0 }
                            : { default: enter, layout: motionTokens.spring.smooth }
                        }
                      >
                        <span className={styles.groupHeading} aria-hidden="true">
                          {group}
                        </span>
                        <AnimatePresence mode="popLayout" initial={false} custom={glide}>
                          {entries.map(({ item, index }) => (
                            // Dexera: each row wraps its option, so an action can sit beside it.
                            <motion.div
                              layout={glide ? "position" : false}
                              key={item.id}
                              data-row={item.id}
                              className={styles.row}
                              onPointerMove={(event) => {
                                // Ignore the synthetic moves browsers send while the list scrolls under a still pointer.
                                if (
                                  event.clientX === lastPointer.current.x &&
                                  event.clientY === lastPointer.current.y
                                )
                                  return;
                                lastPointer.current = { x: event.clientX, y: event.clientY };
                                if (index !== safeActiveIndex) {
                                  pointer.current = true;
                                  setActiveIndex(index);
                                }
                              }}
                              variants={rowExit}
                              initial={reduced ? false : { opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit="exit"
                              transition={
                                reduced
                                  ? { duration: 0 }
                                  : { default: enter, layout: motionTokens.spring.smooth }
                              }
                            >
                              <button
                                id={`${inputId}-${item.id}`}
                                className={`${styles.result} ${item.action ? styles.resultWithAction : ""} ${index === safeActiveIndex ? styles.activeResult : ""}`}
                                type="button"
                                role="option"
                                aria-selected={index === safeActiveIndex}
                                onClick={() => choose(item)}
                              >
                                <span className={styles.itemIcon} aria-hidden="true">
                                  {item.icon ?? <CommandIcon width={16} height={16} />}
                                </span>
                                <span className={styles.resultCopy}>
                                  <strong>{item.label}</strong>
                                  {item.description && <Description text={item.description} />}
                                </span>
                                {item.trailing ? (
                                  <span className={styles.trailing}>{item.trailing}</span>
                                ) : null}
                              </button>
                              {item.action ? (
                                <span className={styles.rowAction}>{item.action}</span>
                              ) : null}
                            </motion.div>
                          ))}
                        </AnimatePresence>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </motion.div>
              ) : loadingLabel ? (
                // Dexera: leaves at once, so the rows take its place without a blank between.
                <motion.div key="loading" exit={{ opacity: 0, transition: { duration: 0 } }}>
                  <Loading
                    loading
                    label={loadingLabel}
                    sample={
                      <SampleRows row={styles.result} icon={<SampleCircle size={16} />}>
                        <span className={styles.resultCopy}>
                          <strong>Filler words</strong>
                        </span>
                      </SampleRows>
                    }
                  >
                    {() => null}
                  </Loading>
                </motion.div>
              ) : (
                <motion.div
                  key="empty"
                  className={styles.empty}
                  initial={
                    reduced
                      ? false
                      : { opacity: 0, y: 6, filter: `blur(${motionTokens.blur.subtle}px)` }
                  }
                  animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                  exit={
                    reduced
                      ? { opacity: 0, transition: { duration: 0 } }
                      : { opacity: 0, y: -4, transition: leave }
                  }
                  transition={enter}
                >
                  <span>
                    <Search width={20} height={20} aria-hidden="true" />
                  </span>
                  <strong>{emptyTitle}</strong>
                  <small>{emptyDescription}</small>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </ScrollArea>
      </motion.div>
    </motion.div>
  );
}

export default CommandPalette;
