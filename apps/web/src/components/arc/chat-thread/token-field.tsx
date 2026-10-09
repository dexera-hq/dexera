"use client";

// Dexera: the composer's rich text, where tokens such as attached context sit inside the
// text as uneditable chips. Not part of Arc (see UI-SOURCES.md).

import type {
  ClipboardEvent as ReactClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  RefObject,
} from "react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import styles from "./chat-thread.module.css";
import type { ChatPart } from "./parts";

export interface ChatToken {
  id: string;
  /** The token as plain text, in `ChatDraft.text`. */
  label: string;
  /** How the token looks in the text: a single element, copied in as it renders. */
  content: ReactNode;
}

export interface TokenFieldHandle {
  /** Focuses the text with the caret where it last was. */
  focus: () => void;
  /** Inserts the token at the caret, or removes it when the text already holds it. */
  toggle: (id: string) => void;
  clear: () => void;
}

interface TokenFieldProps {
  tokens: readonly ChatToken[];
  placeholder: string;
  disabled?: boolean;
  /** The node the composer measures to grow with the text. */
  measureRef: RefObject<HTMLDivElement | null>;
  onChange: (parts: ChatPart[]) => void;
  onEnter: () => void;
}

/** Elements a browser wraps new lines in when it edits rich text. */
const BLOCKS = new Set(["DIV", "P"]);

/** The text's parts, with tokens in place and line breaks as "\n". */
function read(root: HTMLElement): ChatPart[] {
  const parts: ChatPart[] = [];
  const push = (text: string) => {
    if (!text) return;
    const last = parts.at(-1);
    if (typeof last === "string") parts[parts.length - 1] = last + text;
    else parts.push(text);
  };
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) push(child.textContent ?? "");
      else if (child instanceof HTMLElement) {
        if (child.dataset.token) parts.push({ token: child.dataset.token });
        else if (child.tagName === "BR") push("\n");
        else {
          // Browsers without plain-text editing wrap new lines in blocks.
          if (BLOCKS.has(child.tagName) && parts.length > 0) push("\n");
          walk(child);
        }
      }
    }
  };
  walk(root);
  return parts;
}

const isSpace = (text: string | undefined) => !text || /\s/.test(text);

/** The token chip `node` sits in, if any. */
function chipOf(node: Node, root: HTMLElement): HTMLElement | null {
  const element = node instanceof Element ? node : node.parentElement;
  const chip = element?.closest<HTMLElement>("[data-token]");
  return chip && root.contains(chip) ? chip : null;
}

/**
 * The range shrunk off any chip it starts or ends in. A selection can reach into a chip (a
 * double-click on its label), and range edits ignore `contenteditable="false"`, so an edit
 * there would rewrite the chip. A range inside one chip collapses to just after it.
 */
function outsideChips(range: Range, root: HTMLElement): Range {
  const start = chipOf(range.startContainer, root);
  const end = chipOf(range.endContainer, root);
  if (!start && !end) return range;
  const next = range.cloneRange();
  if (end) next.setEndBefore(end);
  if (start) next.setStartAfter(start);
  return next;
}

/** Whether the browser edits plain text natively; Firefox before 136 does not. */
function editsPlainText(): boolean {
  const probe = document.createElement("div");
  try {
    probe.contentEditable = "plaintext-only";
  } catch {
    return false;
  }
  return probe.contentEditable === "plaintext-only";
}

export const TokenField = forwardRef<TokenFieldHandle, TokenFieldProps>(function TokenField(
  { tokens, placeholder, disabled, measureRef, onChange, onEnter },
  ref,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const templatesRef = useRef<HTMLDivElement>(null);
  // Where the caret was in the text, kept while focus is elsewhere (in an attach menu).
  const caret = useRef<Range | null>(null);
  const [empty, setEmpty] = useState(true);
  // Where plain-text editing is missing, the field edits rich text and pastes as plain text.
  const [plain, setPlain] = useState(true);
  useEffect(() => setPlain(editsPlainText()), []);

  useEffect(() => {
    const save = () => {
      const selection = document.getSelection();
      const root = rootRef.current;
      if (!selection?.rangeCount || !root) return;
      const range = selection.getRangeAt(0);
      if (root.contains(range.commonAncestorContainer)) caret.current = range.cloneRange();
    };
    document.addEventListener("selectionchange", save);
    return () => document.removeEventListener("selectionchange", save);
  }, []);

  const changed = () => {
    const root = rootRef.current;
    if (!root) return;
    const parts = read(root);
    const isEmpty = parts.length === 0 || (parts.length === 1 && parts[0] === "\n");
    // A cleared field can keep a stray line break, which would hide the placeholder.
    if (isEmpty && root.childNodes.length > 0) root.replaceChildren();
    setEmpty(isEmpty);
    onChange(isEmpty ? [] : parts);
  };

  const place = (range: Range) => {
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    caret.current = range.cloneRange();
  };

  const insert = (id: string) => {
    const root = rootRef.current;
    const template = templatesRef.current?.querySelector<HTMLElement>(
      `[data-token-template="${CSS.escape(id)}"]`,
    )?.firstElementChild;
    if (!root || !template) return;
    let range = caret.current;
    if (!range || !root.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(root);
      range.collapse(false);
    }
    range = outsideChips(range, root);
    range.deleteContents();
    const chip = template.cloneNode(true) as HTMLElement;
    chip.dataset.token = id;
    chip.contentEditable = "false";
    // Spaces keep the chip apart from the words around it; the one after holds the caret.
    const head = document.createRange();
    head.selectNodeContents(root);
    head.setEnd(range.startContainer, range.startOffset);
    const before = head.toString();
    const nodes: Node[] = [chip, document.createTextNode(" ")];
    if (before && !isSpace(before.at(-1))) nodes.unshift(document.createTextNode(" "));
    const fragment = document.createDocumentFragment();
    fragment.append(...nodes);
    const after = nodes.at(-1) as Text;
    range.insertNode(fragment);
    const next = document.createRange();
    next.setStart(after, 1);
    next.collapse(true);
    caret.current = next;
    if (document.activeElement === root) place(next);
    changed();
  };

  const remove = (chip: HTMLElement) => {
    const next = chip.nextSibling;
    const previous = chip.previousSibling;
    // Takes the chip's trailing space with it, so no double space is left behind.
    if (next?.nodeType === Node.TEXT_NODE && next.textContent?.startsWith(" ")) {
      if (!previous || isSpace(previous.textContent?.at(-1)))
        next.textContent = next.textContent.slice(1);
    }
    chip.remove();
    changed();
  };

  useImperativeHandle(ref, () => ({
    focus: () => {
      const root = rootRef.current;
      if (!root) return;
      root.focus();
      if (caret.current && root.contains(caret.current.commonAncestorContainer)) {
        place(caret.current);
      }
    },
    toggle: (id) => {
      const chip = rootRef.current?.querySelector<HTMLElement>(`[data-token="${CSS.escape(id)}"]`);
      if (chip) remove(chip);
      else insert(id);
    },
    clear: () => {
      rootRef.current?.replaceChildren();
      caret.current = null;
      changed();
    },
  }));

  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const root = rootRef.current;
    const selection = document.getSelection();
    if (plain || !root || !selection?.rangeCount) return;
    event.preventDefault();
    const range = outsideChips(selection.getRangeAt(0), root);
    range.deleteContents();
    const text = document.createTextNode(event.clipboardData.getData("text/plain"));
    range.insertNode(text);
    range.setStartAfter(text);
    range.collapse(true);
    place(range);
    changed();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onEnter();
    }
  };

  return (
    <>
      <div
        ref={(node) => {
          rootRef.current = node;
          measureRef.current = node;
        }}
        className={styles.editor}
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder}
        aria-placeholder={placeholder}
        aria-disabled={disabled || undefined}
        data-empty={empty || undefined}
        tabIndex={disabled ? -1 : 0}
        contentEditable={disabled ? false : plain ? "plaintext-only" : true}
        suppressContentEditableWarning
        spellCheck
        onInput={changed}
        onPaste={onPaste}
        onKeyDown={onKeyDown}
        // Dragging a chip would drop it back as plain text.
        onDragStart={(event) => event.preventDefault()}
      />
      <div ref={templatesRef} hidden>
        {tokens.map((token) => (
          <span key={token.id} data-token-template={token.id}>
            {token.content}
          </span>
        ))}
      </div>
    </>
  );
});
