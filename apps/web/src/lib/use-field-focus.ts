"use client";

import { type RefObject, useCallback, useEffect, useState } from "react";

/** The emailed code's slots, which take focus from their first empty one. */
const CODE_INPUT = 'input[autocomplete="one-time-code"]';

/**
 * Moves focus to a form's field by its input `name` (`code` for the emailed code) once React has
 * drawn the change that asked for it, so a field shown or enabled again by that change is ready.
 * Asking for the same field twice focuses it twice.
 */
export function useFieldFocus<Name extends string>(root: RefObject<HTMLElement | null>) {
  const [target, setTarget] = useState<{ name: Name } | null>(null);
  useEffect(() => {
    if (!target) return;
    root.current
      ?.querySelector<HTMLInputElement>(
        target.name === "code" ? CODE_INPUT : `input[name="${target.name}"]`,
      )
      ?.focus();
  }, [root, target]);
  return useCallback((name: Name) => setTarget({ name }), []);
}
