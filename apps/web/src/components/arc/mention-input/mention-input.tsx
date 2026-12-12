"use client";

import type { Transition } from "motion/react";
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion } from "motion/react";
import type {
  ChangeEvent,
  ClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  UIEvent,
} from "react";
import {
  forwardRef,
  useCallback,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Hash } from "../lib/icons";
import { motionTokens } from "../lib/motion-tokens";
import styles from "./mention-input.module.css";

export type MentionKind = "person" | "channel" | "market";

export interface MentionPerson {
  id: string;
  name: string;
  /** One short line under the name, such as a job title. */
  role?: string;
  /** Portrait URL. Initials show when it is missing. */
  avatar?: string;
  /** Dexera: drawn over the trigger symbol of its token in the field, about 14px. */
  tokenIcon?: ReactNode;
}

export interface MentionChannel {
  id: string;
  name: string;
  description?: string;
  members?: number;
  /** Dexera: drawn in place of the hash, such as a lock for a private channel. */
  icon?: ReactNode;
  /** Dexera: drawn over the trigger symbol of its token in the field, about 14px. */
  tokenIcon?: ReactNode;
}

/** Dexera: a market offered after `$`. The token spells `$` and `name`, such as `$BTC-PERP`. */
export interface MentionMarket {
  id: string;
  /** What the token spells after `$`. */
  name: string;
  /** The readable line, such as "Bitcoin perpetual". */
  title: string;
  /** Words that also find it, such as its base symbol and asset name. */
  keywords?: string;
  /** Its logo. */
  icon?: ReactNode;
  /** A short tag after the title, such as "Perp". */
  tag?: string;
  /** Right aligned, such as its price. */
  trailing?: ReactNode;
  /** Dexera: drawn over the trigger symbol of its token in the field, about 14px. */
  tokenIcon?: ReactNode;
}

/** A mention inside `text`. `start` and `end` are character offsets; the text between them is `@label` or `#label`. */
export interface Mention {
  kind: MentionKind;
  id: string;
  label: string;
  start: number;
  end: number;
}

export interface MentionValue {
  text: string;
  mentions: Mention[];
}

export interface MentionInputHandle {
  focus: () => void;
  /** Inserts text at the caret, as if typed. */
  insert: (text: string) => void;
  /** Types a trigger at the caret so the suggestions open, adding a space first when needed. */
  openSuggestions: (kind: MentionKind) => void;
  /** Dexera: inserts a person as a whole mention at the caret, adding a space first when needed. */
  mention: (person: MentionPerson) => void;
  /** Dexera: replaces a character range with `text` and keeps the caret relative to the edit. */
  replaceRange: (from: number, to: number, text: string) => void;
  /** Dexera: replaces a character range with a whole mention, adding a space after it when needed. */
  mentionRange: (from: number, to: number, mention: Pick<Mention, "kind" | "id" | "label">) => void;
  clear: () => void;
  textarea: HTMLTextAreaElement | null;
}

export interface MentionInputProps {
  value?: MentionValue;
  defaultValue?: MentionValue;
  onChange?: (value: MentionValue) => void;
  /** People offered after `@`. Leave it out to turn person mentions off. */
  people?: MentionPerson[];
  /** Channels offered after `#`. Leave it out to turn channel mentions off. */
  channels?: MentionChannel[];
  /** Dexera: markets offered after `$`. Leave it out to turn market mentions off. */
  markets?: MentionMarket[];
  /** Called when a suggestion becomes a mention. */
  onMentionAdd?: (mention: Mention) => void;
  /** With `submitOnEnter`, Enter submits and Shift+Enter adds a line. */
  onSubmit?: (value: MentionValue) => void;
  submitOnEnter?: boolean;
  placeholder?: string;
  minRows?: number;
  /** The field grows to this many rows, then scrolls. */
  maxRows?: number;
  /** Where suggestions open. `auto` flips above when there is no room below. */
  placement?: "auto" | "top" | "bottom";
  maxSuggestions?: number;
  disabled?: boolean;
  name?: string;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  className?: string;
  /** Dexera: runs for every key the open suggestions do not take, before the input's own keys;
   *  preventing its default skips them, such as submitting on Enter. */
  onKeyDown?: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  /** Dexera: drops the field's border and background, for a field inside another box such as a
   *  chat composer. `--mention-input-padding` and `--mention-input-line-height` set its metrics. */
  bare?: boolean;
}

type Suggestion =
  | { kind: "person"; item: MentionPerson }
  | { kind: "channel"; item: MentionChannel }
  | { kind: "market"; item: MentionMarket };
type Trigger = { kind: MentionKind; start: number; query: string };

const EMPTY: MentionValue = { text: "", mentions: [] };
const SYMBOL: Record<MentionKind, string> = { person: "@", channel: "#", market: "$" };
const TRIGGERS: Record<string, MentionKind> = { "@": "person", "#": "channel", $: "market" };
/** What a query may look like after each trigger. Names run to a few words; a market query starts
 *  with a letter, so prices such as `$94,250` never open the list. */
const QUERY_SHAPE: Record<MentionKind, RegExp> = {
  person: /^[^\s@#$]*( [^\s@#$]*)?$/,
  channel: /^[^\s@#$]*( [^\s@#$]*){0,3}$/,
  market: /^([A-Za-z][A-Za-z0-9-]*)?$/,
};
const NOUNS: Record<MentionKind, [string, string]> = {
  person: ["person", "people"],
  channel: ["channel", "channels"],
  market: ["market", "markets"],
};
const POPOVER_WIDTH = 272;
const { spring, duration, ease } = motionTokens;
const enter = [...ease.enter] as [number, number, number, number];
const standard = [...ease.standard] as [number, number, number, number];
const physical = (visualDuration: number, bounce: number): Transition => {
  const root = (2 * Math.PI) / (visualDuration * 1.2);
  return { type: "spring", stiffness: root * root, damping: 2 * (1 - bounce) * root, mass: 1 };
};
const GLIDE = physical(0.3, 0.1),
  GROW = physical(spring.smooth.visualDuration, 0);
/** First placements. A jump made in the commit that mounts its element never reaches the DOM; an instant animation lands on the first frame. */
const INSTANT: Transition = { duration: 0 };

export const mentionText = (kind: MentionKind, label: string) => `${SYMBOL[kind]}${label}`;

/* Dexera: how a token reads inside the textarea, one character for one, so offsets match the
   value. A token with an icon spells its symbol as a rare glyph about 1em wide that never breaks
   from the name (a dotted square or an arrow, never typed in chat), drawn transparent under the
   icon, each kind its own. A token never wraps inside: its spaces and hyphens do not break. A
   space beside a token is an en space, so the token's outline has room on both sides. */
const SLOT: Record<MentionKind, string> = { person: "\u2b1a", channel: "\u2b60", market: "\u2b62" };
const UNFIELD: Record<string, string> = {
  "\u2b1a": "@",
  "\u2b60": "#",
  "\u2b62": "$",
  "\u2011": "-",
  "\u00a0": " ",
  "\u2002": " ",
};
const FIELD_ONLY = /[\u2b1a\u2b60\u2b62\u2011\u00a0\u2002]/g;
const BESIDE = "\u2002";
/** The textarea's text back as the value's. */
const fromField = (text: string) => text.replace(FIELD_ONLY, (char) => UNFIELD[char] ?? char);
const fieldLabel = (label: string) => label.replace(/-/g, "\u2011").replace(/ /g, "\u00a0");
const fieldToken = (kind: MentionKind, label: string, iconed: boolean) =>
  `${iconed ? SLOT[kind] : SYMBOL[kind]}${fieldLabel(label)}`;

/** Turns a value into storage friendly text, `<@id>` for people and `<#id>` for channels by default. */
export function serializeMentions(
  value: MentionValue,
  format: (mention: Mention) => string = (mention) => `<${SYMBOL[mention.kind]}${mention.id}>`,
) {
  let out = "",
    at = 0;
  for (const mention of [...value.mentions].sort((a, b) => a.start - b.start)) {
    out += value.text.slice(at, mention.start) + format(mention);
    at = mention.end;
  }
  return out + value.text.slice(at);
}

/** Moves mentions along with an edit and drops any the edit touched. `hint` is the caret before the edit, which settles repeated characters. */
function reconcile(previous: MentionValue, text: string, hint: number): Mention[] {
  const a = previous.text;
  let prefix = 0;
  const maxPrefix = Math.min(a.length, text.length, Math.max(0, hint));
  while (prefix < maxPrefix && a[prefix] === text[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < text.length - prefix &&
    a[a.length - 1 - suffix] === text[text.length - 1 - suffix]
  )
    suffix++;
  const oldEnd = a.length - suffix,
    delta = text.length - a.length;
  return previous.mentions
    .flatMap((mention) => {
      if (mention.end <= prefix) return [mention];
      if (mention.start >= oldEnd)
        return [{ ...mention, start: mention.start + delta, end: mention.end + delta }];
      return [];
    })
    .filter(
      (mention) =>
        text.slice(mention.start, mention.end) === mentionText(mention.kind, mention.label),
    );
}

function findTrigger(
  text: string,
  caret: number,
  mentions: Mention[],
  kinds: Record<MentionKind, boolean>,
): Trigger | null {
  for (let index = caret - 1; index >= 0 && index >= caret - 48; index--) {
    const char = text[index]!;
    if (char === "\n") return null;
    const kind = TRIGGERS[char];
    if (!kind) continue;
    if (!kinds[kind]) return null;
    if (index > 0 && !/[\s([{"']/.test(text[index - 1]!)) return null;
    if (mentions.some((mention) => index >= mention.start && index < mention.end)) return null;
    const query = text.slice(index + 1, caret);
    return QUERY_SHAPE[kind].test(query) ? { kind, start: index, query } : null;
  }
  return null;
}

function rank(label: string, extra: string, query: string) {
  const name = label.toLowerCase();
  if (!query) return 1;
  if (name.startsWith(query)) return 4;
  if (name.split(/[\s\-_.]+/).some((word) => word.startsWith(query))) return 3;
  if (name.includes(query)) return 2;
  return extra.toLowerCase().includes(query) ? 1 : 0;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

/** The matched part of a label reads in full contrast; the rest stays quiet. */
function Highlight({ text, query }: { text: string; query: string }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className={styles.match}>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

/**
 * A textarea with `@` people, `#` channel and (Dexera) `$` market mentions. Mentions are atomic: the caret steps over them and one Backspace removes the whole token.
 * The value carries plain text plus a structured `mentions` array with offsets, ready to store or notify.
 */
export const MentionInput = forwardRef<MentionInputHandle, MentionInputProps>(function MentionInput(
  {
    value: valueProp,
    defaultValue,
    onChange,
    people,
    channels,
    markets,
    onMentionAdd,
    onSubmit,
    submitOnEnter = false,
    placeholder,
    minRows = 1,
    maxRows = 8,
    placement = "auto",
    maxSuggestions = 6,
    disabled,
    name,
    id,
    "aria-label": ariaLabel,
    "aria-describedby": describedBy,
    className,
    onKeyDown: onKeyDownProp,
    bare = false,
  },
  ref,
) {
  const reduced = !!useReducedMotion();
  const uid = useId();
  const listId = `${uid}-list`;
  const [inner, setInner] = useState<MentionValue>(defaultValue ?? EMPTY);
  const value = valueProp ?? inner;
  const live = useRef(value);
  useLayoutEffect(() => {
    live.current = value;
  });

  const rootRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const lastCaret = useRef(0);
  const pending = useRef<Mention | null>(null);

  const [caret, setCaret] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);

  const commit = useCallback(
    (next: MentionValue) => {
      if (valueProp === undefined) setInner(next);
      onChange?.(next);
    },
    [onChange, valueProp],
  );

  const kinds = useMemo(
    () => ({ person: !!people?.length, channel: !!channels?.length, market: !!markets?.length }),
    [channels, markets, people],
  );
  const trigger = useMemo(
    () => (caret === null ? null : findTrigger(value.text, caret, value.mentions, kinds)),
    [caret, kinds, value.mentions, value.text],
  );

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!trigger) return [];
    const query = trigger.query.toLowerCase().trim();
    const scored: { entry: Suggestion; score: number }[] =
      trigger.kind === "person"
        ? (people ?? []).map((item) => ({
            entry: { kind: "person" as const, item },
            score: rank(item.name, item.role ?? "", query),
          }))
        : trigger.kind === "channel"
          ? (channels ?? []).map((item) => ({
              entry: { kind: "channel" as const, item },
              score: rank(item.name, item.description ?? "", query),
            }))
          : (markets ?? []).map((item) => ({
              entry: { kind: "market" as const, item },
              score: Math.max(
                rank(item.name, "", query),
                rank(item.keywords ?? "", item.title, query),
              ),
            }));
    return scored
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxSuggestions)
      .map((entry) => entry.entry);
  }, [channels, markets, maxSuggestions, people, trigger]);

  // A sentence that simply continues after an unmatched name closes the list instead of showing an empty state.
  const open =
    focused &&
    !disabled &&
    !!trigger &&
    trigger.start !== dismissed &&
    (suggestions.length > 0 || !trigger.query.includes(" "));
  const activeIndex = Math.min(active, Math.max(0, suggestions.length - 1));
  const queryKey = trigger ? `${trigger.start}:${trigger.query}` : "";
  const [lastQueryKey, setLastQueryKey] = useState(queryKey);
  if (lastQueryKey !== queryKey) {
    setLastQueryKey(queryKey);
    setActive(0);
  }
  if (dismissed !== null && trigger?.start !== dismissed) setDismissed(null);

  /* Selection: the caret never rests inside a token. Arrow keys hop over it; a click lands on the nearest edge. */
  const onSelect = () => {
    const area = areaRef.current;
    if (!area) return;
    let start = area.selectionStart,
      end = area.selectionEnd;
    const collapsed = start === end;
    for (const mention of live.current.mentions) {
      if (collapsed && start > mention.start && start < mention.end) {
        const stepped = Math.abs(start - lastCaret.current) === 1;
        const forward = start > lastCaret.current;
        start = end = stepped
          ? forward
            ? mention.end
            : mention.start
          : start - mention.start < mention.end - start
            ? mention.start
            : mention.end;
      } else if (!collapsed) {
        if (start > mention.start && start < mention.end) start = mention.start;
        if (end > mention.start && end < mention.end) end = mention.end;
      }
    }
    if (start !== area.selectionStart || end !== area.selectionEnd)
      area.setSelectionRange(start, end, area.selectionDirection);
    lastCaret.current = area.selectionStart;
    setCaret(collapsed ? start : null);
  };

  /* Dexera: a token's icon covers its trigger symbol, so the characters keep their places. */
  const tokenIconOf = useCallback(
    (mention: Pick<Mention, "kind" | "id">): ReactNode => {
      const list: readonly { id: string; tokenIcon?: ReactNode }[] =
        (mention.kind === "person" ? people : mention.kind === "channel" ? channels : markets) ??
        [];
      return list.find((item) => item.id === mention.id)?.tokenIcon;
    },
    [channels, markets, people],
  );

  const iconed = useCallback(
    (mention: Pick<Mention, "kind" | "id">) => !!tokenIconOf(mention),
    [tokenIconOf],
  );
  /* Dexera: the value as the textarea spells it. */
  const fieldText = useMemo(() => {
    const chars = value.text.split("");
    for (const mention of value.mentions) {
      const token = fieldToken(mention.kind, mention.label, iconed(mention));
      chars.splice(mention.start, token.length, ...token);
      if (chars[mention.start - 1] === " ") chars[mention.start - 1] = BESIDE;
      if (chars[mention.end] === " ") chars[mention.end] = BESIDE;
    }
    return chars.join("");
  }, [iconed, value.mentions, value.text]);

  const onInput = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const text = fromField(event.target.value);
    typedSelection.current = [event.target.selectionStart, event.target.selectionEnd];
    const mentions = reconcile(live.current, text, lastCaret.current);
    const added = pending.current;
    pending.current = null;
    if (added && text.slice(added.start, added.end) === mentionText(added.kind, added.label)) {
      mentions.push(added);
      mentions.sort((a, b) => a.start - b.start);
    }
    const next = { text, mentions };
    live.current = next;
    commit(next);
    if (added) onMentionAdd?.(added);
    lastCaret.current = event.target.selectionStart;
    setCaret(
      event.target.selectionStart === event.target.selectionEnd
        ? event.target.selectionStart
        : null,
    );
  };

  /** Types through the browser so the change joins the native undo stack; falls back to a direct edit. */
  const typeText = useCallback(
    (text: string, from?: number, to?: number) => {
      const area = areaRef.current;
      if (!area) return;
      area.focus({ preventScroll: true });
      if (from !== undefined) area.setSelectionRange(from, to ?? from);
      lastCaret.current = area.selectionStart;
      const typed =
        typeof document.execCommand === "function" &&
        document.execCommand("insertText", false, text);
      if (typed) return;
      const start = area.selectionStart,
        end = area.selectionEnd,
        current = live.current;
      const nextText = current.text.slice(0, start) + fromField(text) + current.text.slice(end);
      const mentions = reconcile(current, nextText, start);
      const added = pending.current;
      pending.current = null;
      if (added) mentions.push(added);
      mentions.sort((a, b) => a.start - b.start);
      const next = { text: nextText, mentions };
      live.current = next;
      commit(next);
      if (added) onMentionAdd?.(added);
      requestAnimationFrame(() => {
        area.setSelectionRange(start + text.length, start + text.length);
        setCaret(start + text.length);
      });
    },
    [commit, onMentionAdd],
  );

  /* Dexera: copying or cutting from the field gives the value's spelling, `@name` and not the blank. */
  const onClipboard = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const area = event.currentTarget;
    const { selectionStart: start, selectionEnd: end } = area;
    const selected = area.value.slice(start, end);
    const plain = fromField(selected);
    if (plain === selected) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", plain);
    if (event.type === "cut") typeText("", start, end);
  };

  /* Types a whole mention over `from`..`to`, as the field spells it: a space before it when
     `pad` and the text runs up to it, and one after it unless a line break follows. Spaces
     already beside it are typed again as the field's, so the edit matches what the field shows. */
  const typeMention = useCallback(
    (mention: Pick<Mention, "kind" | "id" | "label">, from: number, to: number, pad = false) => {
      const text = live.current.text;
      const before = text[from - 1];
      const after = text[to];
      const lead = before === " " || (pad && before !== undefined && !/\s/.test(before));
      const start = before === " " ? from - 1 : from;
      const end = after === " " ? to + 1 : to;
      const tail = after === undefined || after === " " || !/\s/.test(after);
      const at = from + (before !== " " && lead ? 1 : 0);
      pending.current = {
        ...mention,
        start: at,
        end: at + mentionText(mention.kind, mention.label).length,
      };
      typeText(
        `${lead ? BESIDE : ""}${fieldToken(mention.kind, mention.label, iconed(mention))}${tail ? BESIDE : ""}`,
        start,
        end,
      );
    },
    [iconed, typeText],
  );

  const choose = (suggestion: Suggestion | undefined) => {
    if (!suggestion || !trigger || caret === null) return;
    typeMention(
      { kind: suggestion.kind, id: suggestion.item.id, label: suggestion.item.name },
      trigger.start,
      caret,
    );
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const area = event.currentTarget;
    lastCaret.current = area.selectionStart;
    if (open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (suggestions.length)
          setActive(
            (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) %
              suggestions.length,
          );
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && suggestions.length && !event.shiftKey) {
        event.preventDefault();
        choose(suggestions[activeIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(trigger?.start ?? null);
        return;
      }
    }
    // Dexera: the caller's keys come next, such as Escape to cancel a reply.
    onKeyDownProp?.(event);
    if (event.defaultPrevented) return;
    const start = area.selectionStart,
      end = area.selectionEnd;
    if (start === end && !event.metaKey && (event.key === "Backspace" || event.key === "Delete")) {
      // Select the whole token and let the native delete run, so one keystroke removes it and undo restores it.
      const hit = live.current.mentions.find((mention) =>
        event.key === "Backspace"
          ? start > mention.start && start <= mention.end
          : start >= mention.start && start < mention.end,
      );
      if (hit) area.setSelectionRange(hit.start, hit.end);
      return;
    }
    if (
      event.key === "Enter" &&
      submitOnEnter &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (live.current.text.trim()) onSubmit?.(live.current);
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      focus: () => areaRef.current?.focus(),
      insert: (text) => typeText(text),
      openSuggestions: (kind) => {
        const area = areaRef.current;
        if (!area) return;
        const at = document.activeElement === area ? area.selectionStart : live.current.text.length;
        const before = live.current.text[at - 1];
        setDismissed(null);
        typeText(
          `${before && !/\s/.test(before) ? " " : ""}${SYMBOL[kind]}`,
          at,
          document.activeElement === area ? area.selectionEnd : at,
        );
      },
      mention: (person) => {
        const area = areaRef.current;
        if (!area) return;
        const focused = document.activeElement === area;
        const from = focused ? area.selectionStart : live.current.text.length;
        const to = focused ? area.selectionEnd : from;
        typeMention({ kind: "person", id: person.id, label: person.name }, from, to, true);
      },
      replaceRange: (from, to, text) => {
        const area = areaRef.current;
        if (!area) return;
        const wasFocused = document.activeElement === area;
        const prevStart = wasFocused ? area.selectionStart : live.current.text.length;
        const prevEnd = wasFocused ? area.selectionEnd : prevStart;
        const delta = text.length - (to - from);
        const nextStart = prevStart > to ? prevStart + delta : from + text.length;
        const nextEnd = prevEnd > to ? prevEnd + delta : nextStart;
        typeText(text, from, to);
        requestAnimationFrame(() => {
          area.focus({ preventScroll: true });
          area.setSelectionRange(nextStart, nextEnd);
          lastCaret.current = nextStart;
          setCaret(nextStart === nextEnd ? nextStart : null);
        });
      },
      mentionRange: (from, to, mention) => typeMention(mention, from, to),
      clear: () => {
        commit(EMPTY);
        live.current = EMPTY;
        setCaret(0);
      },
      get textarea() {
        return areaRef.current;
      },
    }),
    [commit, typeMention, typeText],
  );

  /* Autosize: the backdrop mirrors the text, so its height is the content height. The field springs to it within the row limits. */
  const height = useMotionValue<number | "auto">("auto");
  const [limits, setLimits] = useState({ min: 0, max: Infinity });
  const measured = useRef(false);
  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    if (!backdrop) return;
    const style = getComputedStyle(backdrop);
    const line = parseFloat(style.lineHeight) || 24;
    const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const next = { min: line * minRows + pad, max: line * Math.max(minRows, maxRows) + pad };
    setLimits((current) => (current.min === next.min && current.max === next.max ? current : next));
  }, [maxRows, minRows]);
  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    if (!backdrop || !limits.min) return;
    const fit = () => {
      const target = Math.min(limits.max, Math.max(limits.min, backdrop.offsetHeight));
      const current = height.get();
      if (!measured.current || reduced || typeof current !== "number") {
        animate(height, target, INSTANT);
        measured.current = true;
        return;
      }
      if (Math.abs(current - target) > 0.5) animate(height, target, GROW);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(backdrop);
    return () => observer.disconnect();
  }, [height, limits, reduced]);

  /* The popover hangs from the trigger character, measured from a marker in the mirrored text. */
  const [anchor, setAnchor] = useState<{
    x: number;
    y: number;
    line: number;
    above: boolean;
  } | null>(null);
  const measureAnchor = useCallback(() => {
    const marker = backdropRef.current?.querySelector<HTMLElement>("[data-anchor]");
    const root = rootRef.current,
      field = fieldRef.current,
      area = areaRef.current;
    if (!marker || !root || !field || !area) {
      setAnchor(null);
      return;
    }
    const line = parseFloat(getComputedStyle(marker.parentElement ?? marker).lineHeight) || 24;
    const x = Math.max(
      0,
      Math.min(field.offsetLeft + marker.offsetLeft - 10, root.offsetWidth - POPOVER_WIDTH),
    );
    const top = field.offsetTop + marker.offsetTop - area.scrollTop;
    const box = root.getBoundingClientRect();
    const roomBelow = window.innerHeight - (box.top + top + line);
    const above =
      placement === "top" || (placement === "auto" && roomBelow < 300 && box.top + top > roomBelow);
    const y = above ? top - 6 : top + line + 6;
    setAnchor((current) =>
      current &&
      current.x === x &&
      current.y === y &&
      current.above === above &&
      current.line === line
        ? current
        : { x, y, line, above },
    );
  }, [placement]);
  useLayoutEffect(() => {
    if (open) measureAnchor();
  }, [measureAnchor, open, trigger?.start, value.text]);
  // The popover mounts one commit after `open`, once the anchor is measured; the effects below wait for it.
  const shown = open && !!anchor;

  const onScroll = (event: UIEvent<HTMLTextAreaElement>) => {
    const backdrop = backdropRef.current;
    if (backdrop) backdrop.style.transform = `translateY(${-event.currentTarget.scrollTop}px)`;
    measureAnchor();
  };

  /* The list's highlight glides between rows; the panel springs its height as matches come and go. */
  const listRef = useRef<HTMLUListElement>(null);
  const hy = useMotionValue(0),
    hh = useMotionValue(0);
  const placed = useRef(false);
  const panelHeight = useMotionValue<number | "auto">("auto");
  useLayoutEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!row) return;
    if (reduced || !placed.current) {
      animate(hy, row.offsetTop, INSTANT);
      animate(hh, row.offsetHeight, INSTANT);
      placed.current = true;
      return;
    }
    animate(hy, row.offsetTop, GLIDE);
    animate(hh, row.offsetHeight, GLIDE);
  }, [activeIndex, hh, hy, reduced, shown, suggestions]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelSized = useRef(false);
  useLayoutEffect(() => {
    // The leaving list keeps its highlight while it fades; the next open places it fresh.
    if (!shown) {
      panelSized.current = false;
      placed.current = false;
      return;
    }
    const body = bodyRef.current;
    if (!body) return;
    const fit = () => {
      const target = body.offsetHeight;
      if (!panelSized.current || reduced) {
        animate(panelHeight, target, INSTANT);
        panelSized.current = true;
        return;
      }
      animate(panelHeight, target, GROW);
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(body);
    return () => observer.disconnect();
  }, [panelHeight, reduced, shown, trigger?.start]);

  /* Mirror: the same text as the textarea, with tokens drawn in place and a marker at the open trigger. */
  const mirror = useMemo(() => {
    const parts: ReactNode[] = [];
    const markAt = open && trigger ? trigger.start : -1;
    let at = 0;
    const pushText = (from: number, to: number) => {
      if (markAt >= from && markAt < to) {
        parts.push(
          fieldText.slice(from, markAt),
          <span key="anchor" data-anchor="" />,
          fieldText.slice(markAt, to),
        );
      } else parts.push(fieldText.slice(from, to));
    };
    for (const mention of value.mentions) {
      pushText(at, mention.start);
      const icon = tokenIconOf(mention);
      const text = fieldText.slice(mention.start, mention.end);
      parts.push(
        <span
          key={`${mention.start}-${mention.id}`}
          className={styles.token}
          data-kind={mention.kind}
          data-iconed={icon ? "" : undefined}
        >
          {icon ? (
            <>
              <span className={styles.sigil}>
                {text.slice(0, 1)}
                <span className={styles.sigilIcon}>{icon}</span>
              </span>
              {text.slice(1)}
            </>
          ) : (
            text
          )}
        </span>,
      );
      at = mention.end;
    }
    pushText(at, fieldText.length);
    return parts;
  }, [fieldText, open, tokenIconOf, trigger, value.mentions]);

  /* Dexera: when the field's spelling differs from what was typed (a space typed beside a token),
     React rewrites the textarea and its caret jumps to the end, so it goes back where it was. */
  const typedSelection = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    const area = areaRef.current;
    const kept = typedSelection.current;
    typedSelection.current = null;
    if (!area || !kept || document.activeElement !== area) return;
    if (area.selectionStart !== kept[0] || area.selectionEnd !== kept[1])
      area.setSelectionRange(kept[0], kept[1]);
  }, [fieldText]);

  const optionId = (index: number) => `${uid}-option-${index}`;
  const popIn = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: anchor?.above ? 4 : -4 };
  const nouns = NOUNS[trigger?.kind ?? "person"];
  const countLabel = open
    ? suggestions.length
      ? `${suggestions.length} ${suggestions.length === 1 ? nouns[0] : nouns[1]}`
      : "No matches"
    : "";

  return (
    <div
      ref={rootRef}
      className={[styles.root, className].filter(Boolean).join(" ")}
      data-disabled={disabled || undefined}
      data-bare={bare || undefined}
    >
      <motion.div
        ref={fieldRef}
        className={styles.field}
        style={{ height }}
        data-focused={focused || undefined}
      >
        <div ref={backdropRef} className={styles.backdrop} aria-hidden="true">
          {mirror}
          {"\u200b"}
        </div>
        <textarea
          ref={areaRef}
          id={id}
          name={name}
          className={styles.textarea}
          value={fieldText}
          placeholder={placeholder}
          disabled={disabled}
          rows={minRows}
          spellCheck
          role="combobox"
          aria-label={ariaLabel}
          aria-describedby={describedBy}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && suggestions.length ? optionId(activeIndex) : undefined}
          onChange={onInput}
          onCopy={onClipboard}
          onCut={onClipboard}
          onSelect={onSelect}
          onKeyDown={onKeyDown}
          onScroll={onScroll}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setCaret(null);
          }}
        />
      </motion.div>
      <span className={styles.srOnly} aria-live="polite">
        {countLabel}
      </span>
      <AnimatePresence>
        {open && anchor && (
          <motion.div
            key={trigger?.start}
            className={styles.popover}
            data-above={anchor.above || undefined}
            style={{
              left: anchor.x,
              top: anchor.y,
              height: panelHeight,
              transformOrigin: anchor.above ? "14px 100%" : "14px 0",
            }}
            initial={popIn}
            animate={{
              opacity: 1,
              scale: 1,
              y: 0,
              transition: reduced
                ? { duration: duration.fast }
                : { ...spring.snappy, opacity: { duration: duration.fast, ease: enter } },
            }}
            exit={{ ...popIn, transition: { duration: duration.exit * 0.7, ease: standard } }}
            onMouseDown={(event) => event.preventDefault()}
          >
            <div ref={bodyRef} className={styles.popoverBody}>
              {suggestions.length ? (
                <ul
                  ref={listRef}
                  id={listId}
                  role="listbox"
                  aria-label={
                    trigger?.kind === "person"
                      ? "People"
                      : trigger?.kind === "channel"
                        ? "Channels"
                        : "Markets"
                  }
                  className={styles.list}
                >
                  <motion.li
                    aria-hidden="true"
                    className={styles.highlight}
                    style={{ y: hy, height: hh }}
                  />
                  {suggestions.map((suggestion, index) => (
                    <li
                      key={`${suggestion.kind}-${suggestion.item.id}`}
                      id={optionId(index)}
                      role="option"
                      aria-selected={index === activeIndex}
                      data-index={index}
                      className={styles.option}
                      data-kind={suggestion.kind}
                      onPointerMove={() => {
                        if (index !== activeIndex) setActive(index);
                      }}
                      onClick={() => choose(suggestion)}
                    >
                      {suggestion.kind === "person" ? (
                        <span className={styles.avatar} aria-hidden="true">
                          {suggestion.item.avatar ? (
                            // eslint-disable-next-line @next/next/no-img-element -- registry components stay framework agnostic
                            <img
                              src={suggestion.item.avatar}
                              alt=""
                              width={28}
                              height={28}
                              loading="lazy"
                            />
                          ) : (
                            initials(suggestion.item.name)
                          )}
                        </span>
                      ) : suggestion.kind === "market" ? (
                        <span className={styles.logo} aria-hidden="true">
                          {suggestion.item.icon}
                        </span>
                      ) : (
                        <span className={styles.glyph} aria-hidden="true">
                          {suggestion.item.icon ?? <Hash size={16} strokeWidth={1.75} />}
                        </span>
                      )}
                      <span className={styles.optionText}>
                        <span className={styles.optionLabel}>
                          <Highlight
                            text={suggestion.item.name}
                            query={trigger?.query.trim() ?? ""}
                          />
                          {suggestion.kind === "market" && suggestion.item.tag && (
                            <span className={styles.tag}>{suggestion.item.tag}</span>
                          )}
                        </span>
                        {suggestion.kind === "person" ? (
                          suggestion.item.role && (
                            <span className={styles.optionMeta}>{suggestion.item.role}</span>
                          )
                        ) : suggestion.kind === "market" ? (
                          <span className={styles.optionMeta}>{suggestion.item.title}</span>
                        ) : (
                          suggestion.item.description && (
                            <span className={styles.optionMeta}>{suggestion.item.description}</span>
                          )
                        )}
                      </span>
                      {suggestion.kind === "channel" && suggestion.item.members !== undefined && (
                        <span className={styles.count}>{suggestion.item.members}</span>
                      )}
                      {suggestion.kind === "market" && suggestion.item.trailing && (
                        <span className={styles.trailing}>{suggestion.item.trailing}</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>
                  No {nouns[1]} match “{trigger?.query}”
                </p>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

export default MentionInput;
