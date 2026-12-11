"use client";

import { useEffect } from "react";
import { signInHref } from "@/lib/login";

/**
 * Fallback for a dashboard page that renders without a session: sends the browser to sign in
 * with the exact current URL (path and query) as the return path. Pages also redirect on the
 * server; this keeps a page that forgot to from showing anything. React can hydrate while the
 * document is still arriving, so it leaves only once that is in, rather than aborting it. A
 * `stale` cookie (one the API refused) goes through the expired route, which clears it.
 */
export function LoginRedirect({ stale }: { stale: boolean }) {
  useEffect(() => {
    const leave = () =>
      window.location.assign(
        signInHref({ stale }, `${window.location.pathname}${window.location.search}`),
      );
    if (document.readyState !== "loading") return leave();
    document.addEventListener("DOMContentLoaded", leave, { once: true });
    return () => document.removeEventListener("DOMContentLoaded", leave);
  }, [stale]);
  return null;
}
