import type { ErrorBody } from "@dexera/api-client";
import { leaveIfSignedOut } from "./login";
import { reconnectDelay, sleep } from "./sleep";
import { isRefused, type RequestFailed, requestFailure, retryAfter } from "./web-client";

/** Connecting until the first event, then live; reconnecting while a lost stream is retried. */
export type StreamConnection = "connecting" | "live" | "reconnecting";

/** Why following a stream ended. A lost stream never ends it: it is opened again. */
export type StreamEnd =
  /** The caller's own abort. */
  | { kind: "aborted" }
  /** The session ended; the browser is on its way to sign in. */
  | { kind: "signed_out" }
  /** Opening it again cannot help, such as for something that does not exist. */
  | { kind: "refused"; error: RequestFailed };

type ErrorEvent = { type: "error"; error: ErrorBody };

/** `Event`: what the stream sends besides its error event. */
export type LiveStream<Event extends { type: string }> = {
  /** Opens the stream from where the last one got to. */
  open: () => AsyncIterable<Event | ErrorEvent>;
  /** Takes an event; `first` when it is its stream's first. A throw counts as a lost stream. */
  receive: (event: Event, first: boolean) => void | Promise<void>;
  /** The stream was lost, to `error` unless it only ended, and opens again after a wait. */
  lost: (error?: unknown) => void;
  /** Whether an error ends following for good: a refusal (a 4xx) unless set. */
  final?: (error: unknown) => error is RequestFailed;
  /** The longest wait before opening a lost stream again, unless a limit asks for more:
   *  `reconnectDelay`'s own unless set. */
  maxWaitMs?: number | undefined;
  signal: AbortSignal;
};

/** A stream that lasted this long after its first event ended because its time was up. */
const LASTED_MS = 5_000;

/** The failure a stream's error event describes. */
const streamFailure = (error: ErrorBody) =>
  requestFailure(error, error.code === "unauthenticated" ? 401 : 503);

const isError = (event: { type: string }): event is ErrorEvent => event.type === "error";

/**
 * Follows a live stream: opens it, and opens it again whenever it ends, until `signal` aborts or
 * nothing can be had from it any more.
 *
 * Streams end every minute or so, inside Cloudflare's limits. One that worked and ended, or was
 * cut with nothing said to be wrong, opens again at once and nothing is shown as lost. No timer
 * may come between the two: a hidden tab's run as rarely as once a minute, and alerts are
 * evaluated only while a stream is open. Any other end, a stream that lasted no time among them,
 * waits with a jittered backoff, so a server that keeps ending them is never asked in a tight
 * loop.
 */
export async function followStream<Event extends { type: string }>({
  open,
  receive,
  lost,
  final = isRefused,
  maxWaitMs,
  signal,
}: LiveStream<Event>): Promise<StreamEnd> {
  let failures = 0;
  while (!signal.aborted) {
    let startedAt: number | null = null;
    let failure: { error: unknown; cut: boolean } | null = null;
    let told = false;
    try {
      for await (const event of open()) {
        if (signal.aborted) return { kind: "aborted" };
        if (isError(event)) {
          told = true;
          throw streamFailure(event.error);
        }
        await receive(event, startedAt === null);
        startedAt ??= Date.now();
        failures = 0;
      }
    } catch (error) {
      if (signal.aborted) return { kind: "aborted" };
      if (leaveIfSignedOut(error)) return { kind: "signed_out" };
      if (final(error)) return { kind: "refused", error };
      failure = { error, cut: !told };
    }
    if (signal.aborted) return { kind: "aborted" };
    const lasted = startedAt !== null && Date.now() - startedAt >= LASTED_MS;
    if (lasted && failure?.cut !== false) continue;
    // A stream that ends without a single event is failing, not finishing.
    if (failure || startedAt === null) failures += 1;
    lost(failure?.error);
    await sleep(reconnectDelay(failures, retryAfter(failure?.error), maxWaitMs), signal);
  }
  return { kind: "aborted" };
}

/**
 * The events of a stream opened with a signal of its own, which aborts once nothing was heard for
 * `stallMs`: a connection lost while a computer slept can otherwise stay open and silent for good.
 * For streams that send something regularly.
 */
export async function* unstalled<Event>(
  open: (signal: AbortSignal) => AsyncIterable<Event>,
  signal: AbortSignal,
  stallMs: number,
): AsyncGenerator<Event> {
  const stalled = new AbortController();
  const watch = () => setTimeout(() => stalled.abort(), stallMs);
  let timer = watch();
  try {
    for await (const event of open(AbortSignal.any([signal, stalled.signal]))) {
      clearTimeout(timer);
      yield event;
      timer = watch();
    }
  } finally {
    clearTimeout(timer);
  }
}
