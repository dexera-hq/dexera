"use client";

import type { AssistantAttachment, AssistantContext, DeclineReason } from "@dexera/api-client";
import {
  BubbleChatAddIcon,
  HourglassIcon,
  SecurityBlockIcon,
  StopCircleIcon,
} from "@hugeicons/core-free-icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation/conversation";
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
import { AiStatus, type AiStatusStateConfig } from "@/components/rare/ai-status/ai-status";
import { StreamingResponse } from "@/components/rare/streaming-response/streaming-response";
import { WebSearch, type WebSource } from "@/components/rare/web-search/web-search";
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
import { citer, TOOL_ICON, useSources } from "./assistant-reply";
import { isThinking, type Reply, type ReplyPhase, replyLimit, replyPhase } from "./reply";
import { type Turn, useAssistant } from "./use-assistant";

const SUGGESTIONS = [
  "Summarize the market",
  "How volatile is it?",
  "Any news?",
  "Where are the key levels?",
] as const;

type Props = {
  context: AssistantContext;
  /** "BTC perpetual", for the composer placeholder. */
  marketLabel: string;
  /** The signed-in person, shown beside their messages. */
  account: { name: string; avatarSrc?: string };
  /** One-shot question staged by another page (e.g. "Ask Era" on a calendar event). */
  queuedPrompt?: string | null;
};

/** Chat with the contextual assistant about the market on screen. */
export function AssistantChat({ context, marketLabel, account, queuedPrompt }: Props) {
  const { turns, busy, ask, stop, reset } = useAssistant();
  const [composing, setComposing] = useState(false);
  const composer = useRef<ChatComposerHandle>(null);
  // The account data among the draft's chips, which the attach menu shows as checked.
  const [attached, setAttached] = useState<AssistantAttachment[]>([]);
  const lastQueued = useRef<string | null>(null);

  useEffect(() => {
    if (!queuedPrompt || lastQueued.current === queuedPrompt) return;
    lastQueued.current = queuedPrompt;
    void ask([queuedPrompt], context);
  }, [queuedPrompt, ask, context]);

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
      {/* The latest reply's status announces its progress, so the log itself stays quiet. */}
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
    <ReplyView reply={turn} onRetry={onRetry} live={false} />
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
      live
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
  live,
  avatar,
}: {
  reply: Reply;
  onRetry: () => void;
  /** Whether its status announces itself: only the latest reply's does. */
  live: boolean;
  avatar?: ReactNode;
}) {
  const streaming = reply.status === "streaming";
  const thinking = isThinking(reply);
  const settled = settledMood(reply.status);
  // Until the last word has developed, the reply is still being written, whatever the stream says.
  const [developed, setDeveloped] = useState(true);
  const sources = useSources(reply.citations);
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
        <ReplyStatus reply={reply} written={developed} live={live} />
        {reply.reasoning && (
          <Reasoning isStreaming={thinking}>
            <ReasoningTrigger />
            <ReasoningContent>{reply.reasoning}</ReasoningContent>
          </Reasoning>
        )}
        {(reply.tools.length > 0 || reply.citations.length > 0) && (
          <Evidence reply={reply} sources={sources} thinking={thinking} />
        )}
        {reply.text && (
          <StreamingResponse
            text={reply.text}
            // A failed or stopped reply keeps what it said; the rest develops as it arrives.
            status={streaming ? "streaming" : "done"}
            cite={citer(sources)}
            onSettledChange={setDeveloped}
            actions={reply.status === "done"}
            copyLabel="Copy answer"
            retryLabel="Ask again"
            onRetry={onRetry}
            meta={
              <time className={styles.time} dateTime={new Date(reply.createdAt).toISOString()}>
                {formatTime(reply.createdAt)}
              </time>
            }
          />
        )}
        {reply.status === "error" && <ReplyFailure reply={reply} onRetry={onRetry} />}
      </div>
    </li>
  );
}

/** What the assistant declined, by reason. */
const DECLINED: Record<DeclineReason, string> = {
  trade_signal: "Declined to give a trade signal",
};

/** How the status line shows each phase that Rare UI's built-in states don't already cover. */
const PHASES: { [P in ReplyPhase]?: AiStatusStateConfig } = {
  done: { label: (elapsed) => (elapsed ? `Answered in ${elapsed}` : "Answered"), active: false },
  error: { label: `${SITE.assistant} couldn't answer`, active: false },
  stopped: { label: "Stopped", icon: <Icon icon={StopCircleIcon} size={18} />, active: false },
  declined: { icon: <Icon icon={SecurityBlockIcon} size={18} />, active: false },
  refused: {
    label: "Paused by a limit",
    icon: <Icon icon={HourglassIcon} size={18} />,
    active: false,
  },
};

/**
 * What the assistant is doing: thinking, reading a source (named beside it), writing, then how
 * it ended: answered, declined, stopped, refused by a limit, or failed.
 */
function ReplyStatus({ reply, written, live }: { reply: Reply; written: boolean; live: boolean }) {
  const phase = replyPhase(reply, written);
  const running = phase === "researching" ? reply.tools.findLast(isRunning) : undefined;
  return (
    <AiStatus
      state={phase}
      states={PHASES}
      label={phase === "declined" && reply.declined ? DECLINED[reply.declined] : undefined}
      detail={running?.label}
      favicon={running && <Icon icon={TOOL_ICON[running.name]} size={14} />}
      // Older replies keep how they ended without announcing it again.
      role={live ? "status" : undefined}
      className={styles.status}
    />
  );
}

const isRunning = (tool: Reply["tools"][number]) => tool.status === "running";

/**
 * The evidence the assistant gathered: a search pill whose ring fills as each tool finishes,
 * open while it works and folded once it answers, then the cited sources as cards.
 */
function Evidence({
  reply,
  sources,
  thinking,
}: {
  reply: Reply;
  sources: readonly WebSource[];
  thinking: boolean;
}) {
  const [open, setOpen] = useState(thinking);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!thinking && !touched) setOpen(false);
  }, [thinking, touched]);
  const finished = reply.tools.filter((tool) => tool.status !== "running").length;
  const count = sources.length || reply.tools.length;
  return (
    <WebSearch
      sources={sources}
      status={thinking ? "searching" : "done"}
      label={
        thinking ? "Gathering evidence" : `Checked ${count} ${count === 1 ? "source" : "sources"}`
      }
      progress={1 - 0.7 ** finished}
      open={open}
      onOpenChange={(next) => {
        setTouched(true);
        setOpen(next);
      }}
    />
  );
}

/** Why a question went unanswered. The question stays above; asking again waits for a limit to end. */
function ReplyFailure({ reply, onRetry }: { reply: Reply; onRetry: () => void }) {
  const { cooldown, ended, hold } = useCooldown();
  const limit = replyLimit(reply);
  useEffect(() => {
    if (limit && limit.until > Date.now()) hold(limit);
  }, [limit, hold]);
  return (
    <>
      <CooldownNotice cooldown={cooldown} ended={ended} />
      {!cooldown && !limit && (
        <Alert
          tone="danger"
          title={reply.failure?.message ?? `${SITE.assistant} could not answer.`}
        >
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
