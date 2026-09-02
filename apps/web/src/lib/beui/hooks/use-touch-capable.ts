"use client";

import { useEffect, useState } from "react";

/** Returns true when the device exposes any touch-capable pointer. */
export function useTouchCapable() {
  const [canTouch, setCanTouch] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const query = window.matchMedia?.("(any-pointer: coarse)");
    const update = () => setCanTouch(Boolean(query?.matches) || navigator.maxTouchPoints > 0);
    update();
    query?.addEventListener?.("change", update);
    return () => query?.removeEventListener?.("change", update);
  }, []);

  return canTouch;
}
