// Ported from Rare UI (https://rareui.com), github.com/swamimalode07/rare-ui.
// Copyright (c) 2026 Swami Malode. MIT + Commons Clause License Condition v1.0 + Attribution.
"use client";

import { ArrowReloadHorizontalIcon, Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import {
  AnimatePresence,
  motion,
  type Transition,
  useReducedMotion,
  type Variants,
} from "motion/react";
import {
  type ComponentProps,
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "@/components/icon/icon";
import styles from "./streaming-response.module.css";

export type StreamingResponseStatus = "streaming" | "done" | "stopped";

const SPEED = 8;
const MAX_CHUNK = 3;
// A backlog this many words long doubles the pace, so a burst drains fast but never jumps.
const CATCH_UP = 16;
const SENTENCE_PAUSE_MS = 240;
const CLAUSE_PAUSE_MS = 90;
const SHARPEN_MS = 260;
const DEVELOP_MS = 520;
const GLIDE_MS = 180;
const STAGGER_MS = 16;
const MAX_STAGGER_MS = 60;
const COPIED_MS = 1600;

const SWAP: Transition = { type: "spring", duration: 0.35, bounce: 0.2 };
const INSTANT: Transition = { duration: 0 };

const rowVariants: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 4, filter: "blur(4px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: SWAP },
};

type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; children: Inline[] };

type Block =
  | { type: "p"; text: string }
  | { type: "quote"; text: string }
  | { type: "h"; level: number; text: string }
  | { type: "ul"; start: number; items: string[] }
  | { type: "ol"; start: number; items: string[] }
  | { type: "code"; lang: string; text: string };

const FENCE = /^\s*```(.*)$/;
const HEADING = /^(#{1,3})\s+(.*)$/;
const QUOTE = /^>\s?(.*)$/;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const ORDERED = /^\s*(\d+)[.)]\s+(.*)$/;
// Dexera: a citation marker, such as "[2]", inside a word.
const CITATION = /\[(\d+)\]/g;

const startsBlock = (line: string) =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  QUOTE.test(line) ||
  BULLET.test(line) ||
  ORDERED.test(line);

function parseBlocks(src: string): Block[] {
  const lines = src.split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i] ?? "")) {
        body.push(lines[i] ?? "");
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", lang: (fence[1] ?? "").trim(), text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ type: "h", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      i += 1;
      continue;
    }
    const list = BULLET.test(line)
      ? BULLET
      : ORDERED.test(line)
        ? ORDERED
        : QUOTE.test(line)
          ? QUOTE
          : null;
    if (list) {
      const items: string[] = [];
      const start = Number.parseInt(line.match(ORDERED)?.[1] ?? "1", 10);
      while (i < lines.length && list.test(lines[i] ?? "")) {
        const match = (lines[i] ?? "").match(list);
        items.push(match?.[match.length - 1] ?? "");
        i += 1;
      }
      if (list === QUOTE) blocks.push({ type: "quote", text: items.join("\n") });
      else blocks.push({ type: list === BULLET ? "ul" : "ol", start, items });
      continue;
    }
    const body = [line];
    i += 1;
    while (i < lines.length && (lines[i] ?? "").trim() && !startsBlock(lines[i] ?? "")) {
      body.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push({ type: "p", text: body.join("\n") });
  }
  return blocks;
}

// URLs like Wikipedia's carry their own parentheses.
function closingParen(src: string, from: number) {
  let depth = 0;
  for (let i = from; i < src.length; i += 1) {
    if (src[i] === "(") depth += 1;
    else if (src[i] === ")") {
      if (!depth) return i;
      depth -= 1;
    }
  }
  return -1;
}

// While streaming, an unclosed marker counts as closed, so text never flashes raw asterisks.
function parseInline(src: string, final: boolean): Inline[] {
  const out: Inline[] = [];
  let text = "";
  let i = 0;
  const flush = () => {
    if (text) {
      out.push({ type: "text", text });
      text = "";
    }
  };
  const close = (marker: string, from: number) => {
    const end = src.indexOf(marker, from);
    return end < 0 && final ? -2 : end;
  };
  while (i < src.length) {
    const c = src[i] ?? "";
    const next = src[i + 1] ?? "";
    if (c === "`") {
      const end = close("`", i + 1);
      if (end !== -2) {
        flush();
        out.push({ type: "code", text: src.slice(i + 1, end < 0 ? undefined : end) });
        i = end < 0 ? src.length : end + 1;
        continue;
      }
    } else if (c === "*" && next === "*" && src[i + 2] && !/\s/.test(src[i + 2] ?? "")) {
      const end = close("**", i + 2);
      if (end !== -2) {
        flush();
        out.push({
          type: "strong",
          children: parseInline(src.slice(i + 2, end < 0 ? undefined : end), final),
        });
        i = end < 0 ? src.length : end + 2;
        continue;
      }
    } else if (
      (c === "*" || (c === "_" && !/\w/.test(src[i - 1] ?? ""))) &&
      next &&
      !/\s/.test(next)
    ) {
      const end = close(c, i + 1);
      if (end !== -2) {
        flush();
        out.push({
          type: "em",
          children: parseInline(src.slice(i + 1, end < 0 ? undefined : end), final),
        });
        i = end < 0 ? src.length : end + 1;
        continue;
      }
    } else if (c === "[" && !/^\[\d+\]/.test(src.slice(i))) {
      // Dexera: "[n]" is a citation, left in the text for `cite`.
      const bracket = src.indexOf("]", i + 1);
      const after = src[bracket + 1];
      const pending = bracket < 0 || after === undefined;
      if ((pending && !final) || after === "(") {
        const paren = after === "(" ? closingParen(src, bracket + 2) : -1;
        if (!(final && after === "(" && paren < 0)) {
          flush();
          // Dexera: the address is dropped. Generated text is untrusted, so it never links out.
          out.push({
            type: "link",
            children: parseInline(src.slice(i + 1, bracket < 0 ? undefined : bracket), final),
          });
          i = paren >= 0 ? paren + 1 : after === "(" || bracket < 0 ? src.length : bracket + 1;
          continue;
        }
      }
    }
    text += c;
    i += 1;
  }
  flush();
  return out;
}

// Only whole words show while streaming, so a word never appears half typed.
function wordEnds(text: string, final: boolean) {
  const ends: number[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    const end = match.index + match[0].length;
    if (end < text.length || final) ends.push(end);
  }
  return ends;
}

const fresh = { at: 0, n: 0 };

function Word({ animate, children }: { animate: boolean; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !animate) return;
    // Words that mount in the same frame stagger in reading order.
    const now = performance.now();
    if (now - fresh.at > 8) {
      fresh.at = now;
      fresh.n = 0;
    }
    const delay = Math.min(fresh.n * STAGGER_MS, MAX_STAGGER_MS);
    fresh.n += 1;
    el.animate([{ filter: "blur(5px)" }, { filter: "blur(0px)" }], {
      duration: SHARPEN_MS,
      delay,
      easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
      fill: "backwards",
    });
    el.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: DEVELOP_MS,
      delay,
      easing: "cubic-bezier(0.25, 0.6, 0.35, 1)",
      fill: "backwards",
    });
  }, [animate]);
  return <span ref={ref}>{children}</span>;
}

type Ctx = {
  i: number;
  from: number;
  caret: ReactNode;
  cite: ((id: number) => ReactNode) | undefined;
};

/** Dexera: a word with citation markers in it, each replaced by what `cite` draws. */
function citedWord(token: string, cite: Ctx["cite"]): ReactNode {
  if (!cite || !token.includes("[")) return token;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of token.matchAll(CITATION)) {
    const drawn = cite(Number(match[1]));
    if (drawn === null || drawn === undefined) continue;
    if (match.index > last) parts.push(token.slice(last, match.index));
    parts.push(<Fragment key={match.index}>{drawn}</Fragment>);
    last = match.index + match[0].length;
  }
  if (last === 0) return token;
  if (last < token.length) parts.push(token.slice(last));
  // A citation stays on the line of the word before it.
  return <span className={styles.nowrap}>{parts}</span>;
}

function renderInline(nodes: Inline[], ctx: Ctx): ReactNode[] {
  return nodes.flatMap((node): ReactNode[] => {
    const key = ctx.i;
    if (node.type === "text") {
      return node.text.split(/(\s+)/).map((token, t) => {
        if (!token) return null;
        if (/^\s+$/.test(token)) return token.includes("\n") ? <br key={`b${key}-${t}`} /> : token;
        ctx.i += 1;
        return (
          <Word key={`w${ctx.i}`} animate={ctx.i > ctx.from}>
            {citedWord(token, ctx.cite)}
          </Word>
        );
      });
    }
    if (node.type === "code") {
      ctx.i += 1;
      return [
        <Word key={`w${ctx.i}`} animate={ctx.i > ctx.from}>
          <code className={styles.inlineCode}>{node.text}</code>
        </Word>,
      ];
    }
    const children = renderInline(node.children, ctx);
    if (node.type === "strong") return [<strong key={`s${key}`}>{children}</strong>];
    if (node.type === "em") return [<em key={`e${key}`}>{children}</em>];
    return [
      <span key={`a${key}`} className={styles.link}>
        {children}
      </span>,
    ];
  });
}

type CaretTrack = { x: number; y: number; glide?: Animation | undefined } | null;

function Caret({ reduced, trackRef }: { reduced: boolean; trackRef: RefObject<CaretTrack> }) {
  const ref = useRef<HTMLSpanElement>(null);
  // The dot slides to each new word from wherever it visibly is, so a cut slide never snaps back.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const last = trackRef.current;
    const offset =
      (last?.glide?.effect as KeyframeEffect | null | undefined)?.target === el
        ? Number.parseFloat(getComputedStyle(el).translate) || 0
        : 0;
    const rect = el.getBoundingClientRect();
    const x = rect.left - offset;
    if (last && last.x === x && last.y === rect.top) return;
    last?.glide?.cancel();
    const from = last ? last.x + offset - x : 0;
    const sameLine = last && Math.abs(last.y - rect.top) <= 2;
    trackRef.current = {
      x,
      y: rect.top,
      glide:
        sameLine && from < 0 && !reduced
          ? el.animate([{ translate: `${from}px 0` }, { translate: "0 0" }], {
              duration: GLIDE_MS,
              easing: "cubic-bezier(0.25, 0.8, 0.3, 1)",
            })
          : undefined,
    };
  });
  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-slot="streaming-response-caret"
      className={styles.caret}
    />
  );
}

function useCopied() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  };
  return [copied, copy] as const;
}

function CodeBlock({ lang, text, children }: { lang: string; text: string; children: ReactNode }) {
  const [copied, copy] = useCopied();
  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHead}>
        <span className={styles.mono}>{lang || "code"}</span>
        <IconButton label={copied ? "Copied" : "Copy code"} onClick={() => copy(text)}>
          <SwapIcon
            on={copied}
            off={<Icon icon={Copy01Icon} size={14} />}
            onIcon={<Icon icon={Tick02Icon} size={14} />}
          />
        </IconButton>
      </div>
      <pre className={styles.pre}>
        <code>{children}</code>
      </pre>
    </div>
  );
}

function IconButton({ label, ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={styles.iconButton}
      {...props}
    />
  );
}

function SwapIcon({ on, off, onIcon }: { on: boolean; off: ReactNode; onIcon: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <span className={styles.swap}>
      <AnimatePresence initial={false}>
        <motion.span
          key={on ? "on" : "off"}
          className={styles.swapItem}
          initial={{ scale: 0.5, opacity: 0, filter: "blur(3px)" }}
          animate={{ scale: 1, opacity: 1, filter: "blur(0px)" }}
          exit={{ scale: 0.5, opacity: 0, filter: "blur(3px)" }}
          transition={reduced ? INSTANT : SWAP}
        >
          {on ? onIcon : off}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

export type StreamingResponseProps = Omit<ComponentProps<"div">, "children"> & {
  text: string;
  status?: StreamingResponseStatus;
  /** Words a second, before catching up with a backlog. */
  speed?: number;
  /** Shows Copy (and Retry with `onRetry`) once the answer has settled. */
  actions?: boolean;
  /** Dexera: Copy's accessible name. */
  copyLabel?: string;
  /** Dexera: Retry's accessible name. */
  retryLabel?: string;
  onRetry?: () => void;
  onCopy?: (text: string) => void;
  /** Dexera: draws the citation `[id]`, or returns null to leave the marker as text. */
  cite?: (id: number) => ReactNode;
  /** Dexera: shown at the start of the action row, such as when the answer was written. */
  meta?: ReactNode;
  /** Dexera: whether every word has developed, so a status can wait for the text it describes. */
  onSettledChange?: (settled: boolean) => void;
};

/**
 * An answer that develops into focus word by word as it streams, with a quiet caret, then Copy
 * and Retry. Text already there when it mounts shows at once, and reduced motion shows every word
 * as it arrives.
 */
export function StreamingResponse({
  text,
  status = "done",
  speed = SPEED,
  actions = true,
  copyLabel = "Copy",
  retryLabel = "Retry",
  onRetry,
  onCopy,
  cite,
  meta,
  onSettledChange,
  className,
  ...props
}: StreamingResponseProps) {
  const reduced = !!useReducedMotion();
  const streaming = status === "streaming";

  // Text that is already there on mount, like history, shows at once without animating.
  const [initial] = useState(() => (status === "streaming" ? 0 : text.length));
  const [shown, setShown] = useState(initial);
  const [initialWords] = useState(() => {
    const ctx: Ctx = { i: 0, from: Number.POSITIVE_INFINITY, caret: null, cite: undefined };
    for (const block of parseBlocks(text.slice(0, initial))) renderBlock(block, ctx, false);
    return ctx.i;
  });
  const count = useRef(wordEnds(text.slice(0, initial), true).length);
  const wait = useRef(0);
  const [run, setRun] = useState(0);
  const seen = useRef(text.slice(0, initial));

  useEffect(() => {
    if (status === "stopped") return;
    const ends = wordEnds(text, !streaming);
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      wait.current -= Math.min(now - last, 100);
      last = now;
      // Anything but an append, like a regenerated answer, starts over.
      if (!text.startsWith(seen.current)) {
        count.current = 0;
        wait.current = 0;
        setRun((n) => n + 1);
      }
      if (reduced) count.current = ends.length;
      // Words land in uneven chunks after uneven gaps, like tokens off a real model.
      while (wait.current <= 0 && count.current < ends.length) {
        const backlog = ends.length - count.current;
        const chunk = 1 + Math.floor(Math.random() * MAX_CHUNK) + Math.floor(backlog / CATCH_UP);
        count.current = Math.min(ends.length, count.current + chunk);
        const tail = text[(ends[count.current - 1] ?? 1) - 1] ?? "";
        const pause = /[.!?]/.test(tail)
          ? SENTENCE_PAUSE_MS
          : /[,;:]/.test(tail)
            ? CLAUSE_PAUSE_MS
            : 0;
        const gap = ((chunk * 1000) / Math.max(speed, 1)) * (0.5 + Math.random());
        wait.current += (gap + pause) / (1 + backlog / CATCH_UP);
      }
      // A finished answer ending in whitespace still counts as fully shown.
      const end =
        !streaming && count.current >= ends.length ? text.length : (ends[count.current - 1] ?? 0);
      seen.current = text.slice(0, end);
      setShown(end);
      if (count.current < ends.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, status, streaming, speed, reduced]);

  const visible = text.slice(0, shown);
  const settled = status === "stopped" || (!streaming && shown >= text.length);
  const caretTrack = useRef<CaretTrack>(null);
  const caret = !settled ? <Caret key="caret" reduced={reduced} trackRef={caretTrack} /> : null;

  const settledChange = useRef(onSettledChange);
  settledChange.current = onSettledChange;
  useEffect(() => {
    settledChange.current?.(settled);
  }, [settled]);

  const ctx: Ctx = {
    i: 0,
    from: reduced ? Number.POSITIVE_INFINITY : run ? 0 : initialWords,
    caret,
    cite,
  };
  const blocks = parseBlocks(visible);
  const content = blocks.map((block, n) => (
    // Blocks only grow at the end while streaming.
    <Fragment key={`b${run}-${n}`}>
      {renderBlock(block, ctx, n === blocks.length - 1 && !!caret, !streaming)}
    </Fragment>
  ));

  const [copied, copy] = useCopied();
  const [spins, setSpins] = useState(0);

  return (
    <div
      data-slot="streaming-response"
      data-status={status}
      aria-busy={!settled}
      className={`${styles.root} ${className ?? ""}`}
      {...props}
    >
      <div className={styles.body}>{content.length ? content : caret && <p>{caret}</p>}</div>

      <AnimatePresence>
        {actions && settled && (
          <motion.div
            key="actions"
            data-slot="streaming-response-actions"
            variants={rowVariants}
            initial={reduced ? false : "hidden"}
            animate="show"
            exit="hidden"
            className={styles.actions}
          >
            {meta && <motion.span variants={itemVariants}>{meta}</motion.span>}
            <motion.span variants={itemVariants}>
              <IconButton
                label={copied ? "Copied" : copyLabel}
                onClick={() => {
                  // After a stop, copy what the reader actually saw.
                  const value = status === "stopped" ? visible : text;
                  copy(value);
                  onCopy?.(value);
                }}
              >
                <SwapIcon
                  on={copied}
                  off={<Icon icon={Copy01Icon} />}
                  onIcon={<Icon icon={Tick02Icon} />}
                />
              </IconButton>
            </motion.span>
            {onRetry && (
              <motion.span variants={itemVariants}>
                <IconButton
                  label={retryLabel}
                  onClick={() => {
                    setSpins((n) => n + 1);
                    onRetry();
                  }}
                >
                  <motion.span
                    key={spins}
                    className={styles.swapItem}
                    initial={spins && !reduced ? { rotate: 0 } : false}
                    animate={{ rotate: -360 }}
                    transition={reduced ? INSTANT : { type: "spring", duration: 0.7, bounce: 0.2 }}
                  >
                    <Icon icon={ArrowReloadHorizontalIcon} />
                  </motion.span>
                </IconButton>
              </motion.span>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function renderBlock(block: Block, ctx: Ctx, caret: boolean, final = true): ReactNode {
  const inline = (src: string, withCaret: boolean) => {
    const nodes = renderInline(parseInline(src, final), ctx);
    return withCaret ? [...nodes, ctx.caret] : nodes;
  };
  if (block.type === "code") {
    // Each line fades in as a unit, since code reads by line rather than by word.
    const lines = block.text.split("\n").map((line, n) => {
      ctx.i += 1;
      return (
        <Fragment key={`l${ctx.i}`}>
          {n > 0 && "\n"}
          <Word animate={ctx.i > ctx.from}>{line}</Word>
        </Fragment>
      );
    });
    return (
      <CodeBlock lang={block.lang} text={block.text}>
        {lines}
        {caret && ctx.caret}
      </CodeBlock>
    );
  }
  if (block.type === "h") {
    // Dexera: headings inside an answer are paragraphs in medium weight, so the page's outline
    // stays the page's.
    return <p className={styles.heading}>{inline(block.text, caret)}</p>;
  }
  if (block.type === "quote") {
    return <blockquote className={styles.quote}>{inline(block.text, caret)}</blockquote>;
  }
  if (block.type === "ul" || block.type === "ol") {
    const List = block.type;
    return (
      <List
        start={block.type === "ol" && block.start !== 1 ? block.start : undefined}
        className={styles.list}
      >
        {block.items.map((item, n) => (
          // Items only grow at the end while streaming.
          <li key={n}>{inline(item, caret && n === block.items.length - 1)}</li>
        ))}
      </List>
    );
  }
  return <p>{inline(block.text, caret)}</p>;
}

export default StreamingResponse;
