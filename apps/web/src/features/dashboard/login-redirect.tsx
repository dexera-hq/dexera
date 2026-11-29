"use client";

import { useEffect } from "react";
import { goToLogin } from "@/lib/login";

/**
 * Fallback for a dashboard page that renders without a session: sends the browser to sign in
 * with the exact current URL (path and query) as the return path. Pages also redirect on the
 * server; this keeps a page that forgot to from showing anything. React can hydrate while the
 * document is still arriving, so it leaves only once that is in, rather than aborting it.
 */
export function LoginRedirect() {
  useEffect(() => {
    if (document.readyState !== "loading") return goToLogin();
    document.addEventListener("DOMContentLoaded", goToLogin, { once: true });
    return () => document.removeEventListener("DOMContentLoaded", goToLogin);
  }, []);
  return null;
}
