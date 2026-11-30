"use client";

import type { AssistantAttachment, AssistantContext, ToolName } from "@dexera/api-client";
import {
  BubbleChatAddIcon,
  ChartCandlestickIcon,
  ChartLineData01Icon,
  FolderLibraryIcon,
  News01Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  ChainOfThought,
  ChainOfThoughtContent,
  ChainOfThoughtHeader,
  ChainOfThoughtStep,
  type ChainOfThoughtStepStatus,
} from "@/components/ai-elements/chain-of-thought/chain-of-thought";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation/conversation";
import { CopyAction, MessageActions } from "@/components/ai-elements/message/message";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning/reasoning";
import { Suggestion, Suggestions } from "@/components/ai-elements/suggestion/suggestion";
import { Alert } from "@/components/arc/alert/alert";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { ChatComposer, type ChatComposerHandle } from "@/components/arc/chat-thread/chat-thread";
import { BloubAvatar, type LookPoint } from "@/components/bloub/bloub-avatar";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { SITE } from "@/lib/site";
import { formatTime } from "@/lib/time";
import styles from "./assistant.module.css";
import {
  ATTACHMENT_TOKENS,
  AttachMenu,
  isAttachment,
  QuestionText,
  toQuestion,
} from "./assistant-attachments";
import { settledMood, useReplyMood } from "./assistant-mood";
import { ReplyText } from "./assistant-reply";
import { isThinking, type Reply, type ToolStep } from "./reply";
import { type Turn, useAssistant } from "./use-assistant";

const SUGGESTIONS = [
  "Summarize the market",
  "How volatile is it?",
  "Any news?",
  "Where are the key levels?",
] as const;

const TOOL_ICON: Record<ToolName, IconSvgElement> = {
  market_candles: ChartCandlestickIcon,
  market_ticker: ChartLineData01Icon,
  news_search: News01Icon,
  account_data: Wallet01Icon,
};

type Props = {
  context: AssistantContext;
  /** "BTC perpetual", for the composer placeholder. */
  marketLabel: string;
  /** The signed-in person, shown beside their messages. */
  account: { name: string; avatarSrc?: string };
};

/** Chat with the contextual assistant about the market on screen. */
export function AssistantChat({ context, marketLabel, account }: Props) {
  const { turns, busy, ask, stop, reset } = useAssistant();
  const [composing, setComposing] = useState(false);
  const composer = useRef<ChatComposerHandle>(null);
  // The account data among the draft's chips, which the attach menu shows as checked.
  const [attached, setAttached] = useState<AssistantAttachment[]>([]);
  const last = turns.at(-1);
  const working = last?.role === "assistant" ? last : undefined;

  const retry = (replyIndex: number) => {
    const question = turns[replyIndex - 1];
    if (question?.role === "user") void ask(question.parts, question.context);
  };

  return (
    <div className={styles.chat}>
      <div className={styles.header}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={turns.length === 0}
          onClick={() => {
            reset();
            composer.current?.clear();
          }}
        >
          <Icon icon={BubbleChatAddIcon} />
          New conversation
        </Button>
      </div>
      {/* The status line below announces progress, so the log itself stays quiet. */}
      <Conversation className={styles.log} aria-label="Conversation" aria-live="off">
        {turns.length === 0 ? (
          <section className={styles.empty} aria-labelledby="assistant-empty-title">
            <Greeter composing={composing} />
            <h3 id="assistant-empty-title" className={styles.emptyTitle}>
              Hi, I'm {SITE.assistant}
            </h3>
            <p className={styles.emptyText}>What would you like to know about {marketLabel}?</p>
          </section>
        ) : (
          <ConversationContent>
            <ol className={styles.turns}>
              {turns.map((turn, index) => (
                <TurnView
                  key={turn.id}
                  turn={turn}
                  latest={index === turns.length - 1}
                  account={account}
                  onRetry={() => retry(index)}
                />
              ))}
            </ol>
          </ConversationContent>
        )}
        <ConversationScrollButton />
      </Conversation>
      <p className={styles.srOnly} role="status">
        {working?.status === "streaming" ? (isThinking(working) ? "Thinking" : "Answering") : ""}
        {working?.status === "done" ? "Answer ready" : ""}
      </p>
      {/* Focus events bubble, so the greeter knows when someone is typing. */}
      <div
        className={styles.composer}
        onFocus={() => setComposing(true)}
        onBlur={() => setComposing(false)}
      >
        <Suggestions layout="scroll" label="Suggested questions">
          {SUGGESTIONS.map((suggestion) => (
            <Suggestion
              key={suggestion}
              suggestion={suggestion}
              disabled={busy}
              onClick={(text) => void ask([text], context)}
            />
          ))}
        </Suggestions>
        <ChatComposer
          ref={composer}
          layout="stacked"
          allowAttachments={false}
          tokens={ATTACHMENT_TOKENS}
          onTokensChange={(ids) => setAttached(ids.filter(isAttachment))}
          tools={
            <AttachMenu
              attached={attached}
              onToggle={(kind) => composer.current?.toggleToken(kind)}
              onPicked={() => composer.current?.focus()}
              disabled={busy}
            />
          }
          placeholder={`Message ${SITE.assistant} about ${marketLabel}`}
          disabled={busy}
          busy={busy}
          onStop={stop}
          onSend={(draft) => void ask(toQuestion(draft.parts ?? [draft.text]), context)}
          className={styles.composerInput}
        />
      </div>
    </div>
  );
}

/** Straight below the avatar, where the composer is. */
const COMPOSER: LookPoint = { nx: 0, ny: 1 };

/**
 * The empty conversation's avatar: its eyes follow the pointer, it smiles when the pointer is
 * on it, and it watches the composer while someone types.
 */
function Greeter({ composing }: { composing: boolean }) {
  const [hovered, setHovered] = useState(false);
  return (
    <span
      className={styles.greeter}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <BloubAvatar
        size={72}
        label={SITE.assistant}
        follow
        lookAt={composing ? COMPOSER : null}
        expression={hovered ? "happy" : composing ? "attentive" : "neutral"}
      />
    </span>
  );
}

function TurnView({
  turn,
  latest,
  account,
  onRetry,
}: {
  turn: Turn;
  latest: boolean;
  account: Props["account"];
  onRetry: () => void;
}) {
  if (turn.role === "user") {
    return (
      <li className={`${styles.turn} ${styles.user}`}>
        <div className={styles.userBody}>
          <p className={styles.srOnly}>You said</p>
          <p className={styles.bubble}>
            <QuestionText parts={turn.parts} />
          </p>
        </div>
        <Avatar
          name={account.name}
          size="sm"
          className={styles.avatar}
          {...(account.avatarSrc ? { src: account.avatarSrc } : {})}
        />
      </li>
    );
  }
  return latest ? (
    <LatestReply reply={turn} onRetry={onRetry} />
  ) : (
    <ReplyView reply={turn} onRetry={onRetry} />
  );
}

/**
 * The newest reply's avatar lives: it acts out the reply's progress, reacts, then plays now
 * and then. It never follows the pointer; only the empty conversation's greeter does.
 */
function LatestReply({ reply, onRetry }: { reply: Reply; onRetry: () => void }) {
  const mood = useReplyMood(reply);
  return (
    <ReplyView
      reply={reply}
      onRetry={onRetry}
      avatar={
        <BloubAvatar
          size={28}
          state={mood.state}
          expression={mood.expression}
          // Once the reply has settled, the avatar keeps living instead of freezing.
          playful={reply.status === "done"}
          className={styles.avatar}
        />
      }
    />
  );
}

function ReplyView({
  reply,
  onRetry,
  avatar,
}: {
  reply: Reply;
  onRetry: () => void;
  avatar?: ReactNode;
}) {
  const streaming = reply.status === "streaming";
  const thinking = isThinking(reply);
  const settled = settledMood(reply.status);
  return (
    <li className={`${styles.turn} ${styles.reply}`} aria-busy={streaming}>
      {/* Older replies keep a still frame of how they ended. */}
      {avatar ?? (
        <BloubAvatar
          size={28}
          still
          state={settled.state}
          expression={settled.expression}
          className={styles.avatar}
        />
      )}
      <div className={styles.replyBody}>
        <p className={styles.srOnly}>{SITE.assistant} replied</p>
        {reply.reasoning && (
          <Reasoning isStreaming={thinking}>
            <ReasoningTrigger />
            <ReasoningContent>{reply.reasoning}</ReasoningContent>
          </Reasoning>
        )}
        {reply.tools.length > 0 && (
          <ToolSteps tools={reply.tools} thinking={thinking} reply={reply} />
        )}
        {reply.text && <ReplyText text={reply.text} citations={reply.citations} now={Date.now()} />}
        {reply.status === "error" && <ReplyFailure reply={reply} onRetry={onRetry} />}
        {reply.status === "stopped" && <p className={styles.stopped}>Stopped</p>}
        {reply.status === "done" && reply.text && (
          // Hidden until the reply is hovered or focused; always shown where there is no hover.
          <MessageActions className={styles.actions}>
            <time className={styles.time} dateTime={new Date(reply.createdAt).toISOString()}>
              {formatTime(reply.createdAt)}
            </time>
            <CopyAction text={reply.text} label="Copy answer" />
          </MessageActions>
        )}
      </div>
    </li>
  );
}

function stepStatus(tool: ToolStep, reply: Reply): ChainOfThoughtStepStatus {
  if (tool.status === "completed") return "complete";
  if (tool.status === "failed") return "failed";
  // A call still running when the reply stopped or failed never finished.
  return reply.status === "streaming" ? "active" : "failed";
}

/** The evidence the assistant gathered: open while it works, folded once it answers. */
function ToolSteps({
  tools,
  thinking,
  reply,
}: {
  tools: readonly ToolStep[];
  thinking: boolean;
  reply: Reply;
}) {
  const [open, setOpen] = useState(thinking);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!thinking && !touched) setOpen(false);
  }, [thinking, touched]);
  return (
    <ChainOfThought
      open={open}
      onOpenChange={(next) => {
        setTouched(true);
        setOpen(next);
      }}
    >
      <ChainOfThoughtHeader icon={FolderLibraryIcon}>
        {thinking
          ? "Gathering evidence"
          : `Checked ${tools.length} ${tools.length === 1 ? "source" : "sources"}`}
      </ChainOfThoughtHeader>
      <ChainOfThoughtContent>
        {tools.map((tool) => (
          <ChainOfThoughtStep
            key={tool.id}
            icon={TOOL_ICON[tool.name]}
            label={tool.label}
            description={tool.summary}
            status={stepStatus(tool, reply)}
          />
        ))}
      </ChainOfThoughtContent>
    </ChainOfThought>
  );
}

/** Why a question went unanswered. The question stays above; asking again waits for a limit to end. */
function ReplyFailure({ reply, onRetry }: { reply: Reply; onRetry: () => void }) {
  const { cooldown, ended, hold } = useCooldown();
  const { failure } = reply;
  const limit = failure && "until" in failure ? failure : null;
  useEffect(() => {
    if (limit && limit.until > Date.now()) hold(limit);
  }, [limit, hold]);
  return (
    <>
      <CooldownNotice cooldown={cooldown} ended={ended} />
      {!cooldown && !limit && (
        <Alert tone="danger" title={failure?.message ?? `${SITE.assistant} could not answer.`}>
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </Alert>
      )}
      {limit && (
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={cooldown !== null}
            focusableWhenDisabled
            onClick={onRetry}
          >
            Try again
          </Button>
        </div>
      )}
    </>
  );
}
