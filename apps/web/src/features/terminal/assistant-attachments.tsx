"use client";

import type { AssistantAttachment } from "@dexera/api-client";
import {
  AnalyticsUpIcon,
  ArrowDataTransferHorizontalIcon,
  PieChartIcon,
  PlusSignIcon,
  Task01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type CSSProperties, Fragment, useRef } from "react";
import {
  ChatComposerTool,
  type ChatPart,
  type ChatToken,
  clipParts,
  partsText,
} from "@/components/arc/chat-thread/chat-thread";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import styles from "./assistant.module.css";

/** Account data a question can carry, in menu order, each with its own hue (theme.css). */
const ATTACHMENTS: Record<
  AssistantAttachment,
  { label: string; icon: IconSvgElement; hue: string }
> = {
  latest_trade: {
    label: "Latest trade",
    icon: ArrowDataTransferHorizontalIcon,
    hue: "var(--attachment-trade)",
  },
  open_positions: {
    label: "Open positions",
    icon: AnalyticsUpIcon,
    hue: "var(--attachment-positions)",
  },
  open_orders: { label: "Open orders", icon: Task01Icon, hue: "var(--attachment-orders)" },
  portfolio: { label: "Portfolio", icon: PieChartIcon, hue: "var(--attachment-portfolio)" },
};

const KINDS = Object.keys(ATTACHMENTS) as AssistantAttachment[];

export const isAttachment = (id: string): id is AssistantAttachment =>
  Object.hasOwn(ATTACHMENTS, id);

/** A question as the person put it: runs of words, with attached account data in place. */
export type QuestionPart = ChatPart<AssistantAttachment>;

/** The composer's parts as a question, keeping only tokens that are account data. */
export const toQuestion = (parts: readonly ChatPart[]): QuestionPart[] =>
  parts.filter(
    (part): part is QuestionPart => typeof part === "string" || isAttachment(part.token),
  );

const labelOf = (kind: AssistantAttachment) => ATTACHMENTS[kind].label;

/** The question as the API reads it, each attachment spelled as its label. */
export const questionText = (parts: readonly QuestionPart[]): string => partsText(parts, labelOf);

/**
 * The question cut to `max` characters as the API reads it, so the conversation shows what was
 * sent. An attachment whose label no longer fits is dropped with the rest.
 */
export const clipQuestion = (parts: readonly QuestionPart[], max: number): QuestionPart[] =>
  clipParts(parts, max, labelOf);

/** The plus in the composer: a menu of account data to put in the text, each a checkbox. */
export function AttachMenu({
  attached,
  onToggle,
  onPicked,
  disabled,
}: {
  attached: readonly AssistantAttachment[];
  onToggle: (kind: AssistantAttachment) => void;
  /** After a pick closes the menu, instead of focusing the plus again. */
  onPicked: () => void;
  disabled?: boolean;
}) {
  const picked = useRef(false);
  return (
    <DropdownMenu
      label="Attach from your account"
      side="top"
      align="end"
      disabled={disabled}
      onCloseAutoFocus={(event) => {
        if (!picked.current) return;
        picked.current = false;
        event.preventDefault();
        onPicked();
      }}
      trigger={
        <ChatComposerTool aria-label="Attach">
          <HugeiconsIcon icon={PlusSignIcon} size={18} strokeWidth={1.75} aria-hidden />
        </ChatComposerTool>
      }
      items={KINDS.map((kind) => {
        const { label, icon, hue } = ATTACHMENTS[kind];
        return {
          label,
          icon: <HugeiconsIcon icon={icon} size={16} strokeWidth={1.75} style={{ color: hue }} />,
          checked: attached.includes(kind),
          onSelect: () => {
            picked.current = true;
            onToggle(kind);
          },
        };
      })}
    />
  );
}

/** Attached account data as it sits in the text: a small chip in the kind's hue. */
function AttachmentChip({ kind }: { kind: AssistantAttachment }) {
  const { label, icon, hue } = ATTACHMENTS[kind];
  return (
    <span className={styles.chip} style={{ "--chip-hue": hue } as CSSProperties}>
      <HugeiconsIcon
        icon={icon}
        size={13}
        strokeWidth={2}
        aria-hidden
        className={styles.chipIcon}
      />
      {label}
    </span>
  );
}

/** The composer's tokens: every kind, drawn as its chip. */
export const ATTACHMENT_TOKENS: readonly ChatToken[] = KINDS.map((kind) => ({
  id: kind,
  label: ATTACHMENTS[kind].label,
  content: <AttachmentChip kind={kind} />,
}));

/** A sent question, its attachments in place among the words. */
export function QuestionText({ parts }: { parts: readonly QuestionPart[] }) {
  return parts.map((part, index) =>
    typeof part === "string" ? (
      <Fragment key={index}>{part}</Fragment>
    ) : (
      <AttachmentChip key={part.token} kind={part.token} />
    ),
  );
}
