"use client";

import { useCallback, useState } from "react";

/**
 * A dialog about one thing at a time: what it shows, whether it is open, and a key new with each
 * opening, so each mounts it afresh. The last one stays while it fades out.
 */
export function useOpened<T>() {
  const [opened, setOpened] = useState<{ shown: T; open: boolean; key: number } | null>(null);
  const show = useCallback(
    (shown: T) => setOpened((current) => ({ shown, open: true, key: (current?.key ?? 0) + 1 })),
    [],
  );
  const close = useCallback(
    () => setOpened((current) => current && { ...current, open: false }),
    [],
  );
  return { opened, show, close };
}
