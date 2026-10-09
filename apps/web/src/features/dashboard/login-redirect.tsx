"use client";

import { useEffect } from "react";
import { goToLogin } from "@/lib/login";

/**
 * Fallback for a dashboard page that renders without a session: sends the browser to sign in
 * with the exact current URL (path and query) as the return path. Pages also redirect on the
 * server; this keeps a page that forgot to from showing anything.
 */
export function LoginRedirect() {
  useEffect(() => goToLogin(), []);
  return null;
}
