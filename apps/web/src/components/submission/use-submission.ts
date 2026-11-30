"use client";

import type { ErrorCode } from "@dexera/api-client";
import { useCallback, useState } from "react";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { leaveIfSignedOut } from "@/lib/login";
import { errorCode, failureMessage } from "@/lib/web-client";

/** What is wrong, by field; `form` is what concerns no single one. */
export type Problems<Field extends string> = Partial<Record<Field | "form", string | undefined>>;

/**
 * One form's submissions: one at a time, none while a limit holds it, and each failure beside the
 * field its code concerns. After a success it stays pending, so the button keeps its spinner as
 * the form leaves; a form that stays mounted calls `reset`.
 */
export function useSubmission<Field extends string = never>(
  fieldOf: Partial<Record<ErrorCode, Field>> = {},
) {
  const [pending, setPending] = useState(false);
  const [problems, setProblems] = useState<Problems<Field>>({});
  const limit = useCooldown();
  const held = limit.cooldown !== null;

  /** Runs `action` unless something in `invalid` stops it, then `done` with its result. */
  const submit = async <T>(
    invalid: Problems<Field>,
    action: () => Promise<T>,
    done: (result: T) => void,
  ) => {
    if (pending || held) return;
    setProblems(invalid);
    if (Object.values(invalid).some(Boolean)) return;
    setPending(true);
    let result: T;
    try {
      result = await action();
    } catch (error) {
      setPending(false);
      if (leaveIfSignedOut(error) || limit.holdFor(error)) return;
      const code = errorCode(error);
      const field: Field | "form" = (code && fieldOf[code]) ?? "form";
      setProblems({ [field]: failureMessage(error) } as Problems<Field>);
      return;
    }
    done(result);
  };

  const reset = useCallback(() => {
    setPending(false);
    setProblems({});
  }, []);
  return { pending, problems, setProblems, limit, held, submit, reset };
}
