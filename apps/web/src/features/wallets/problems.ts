/**
 * Why a wallet did not answer as asked, and the codes that say so: EIP-1193's, JSON-RPC's, and
 * -32002, with which wallets say an earlier request still waits.
 */
const CODES = {
  rejected: [4001],
  unauthorized: [4100],
  unsupported: [4200, -32601],
  offline: [4900, 4901],
  pending: [-32002],
  expired: [-32003],
  /** Anything else. */
  odd: [],
} as const satisfies Record<string, readonly number[]>;

export type Problem = keyof typeof CODES;

const PROBLEMS = new Map<unknown, Problem>(
  (Object.keys(CODES) as Problem[]).flatMap((problem) =>
    CODES[problem].map((code) => [code, problem] as const),
  ),
);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** What a wallet's refusal means. */
export const problemOf = (error: unknown): Problem =>
  PROBLEMS.get(isRecord(error) ? error.code : undefined) ?? "odd";

/** How a wallet of our own making refuses. */
export const refusal = (problem: Exclude<Problem, "odd">) =>
  Object.assign(new Error(problem), { code: CODES[problem][0] });

export class WalletProblem extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
    this.name = "WalletProblem";
  }
}
