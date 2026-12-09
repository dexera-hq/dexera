import type { RequestFailed } from "./web-client";

/** How a tab follows something live, a stream or repeated checks: connecting until the first
 *  answer, then live; reconnecting while a failure is retried. */
export type Connection = "connecting" | "live" | "reconnecting";

/** Why following ended. A lost stream or failed check never ends it: it is retried after a wait. */
export type FollowEnd =
  /** The caller's own abort. */
  | { kind: "aborted" }
  /** The session ended; the browser is on its way to sign in. */
  | { kind: "signed_out" }
  /** Trying again cannot help, such as for something that does not exist. */
  | { kind: "refused"; error: RequestFailed };
