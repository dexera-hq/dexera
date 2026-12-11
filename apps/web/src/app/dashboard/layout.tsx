import type { ReactNode } from "react";
import { LoginRedirect } from "@/features/dashboard/login-redirect";
import { SessionUnavailable } from "@/features/dashboard/session-unavailable";
import { sessionState } from "@/lib/server/account";
import { servedControls, servedPane } from "@/lib/server/preferences";
import { DashboardFrame } from "./dashboard-frame";

/**
 * Signed-in only. Each page redirects signed-out visitors on the server with its full path
 * (`requireAccount`); a layout cannot read the URL, so here a signed-out request renders no
 * page at all and the browser is sent to sign in with the URL it is on. When the API cannot
 * answer, the session may still be valid, so the person is told and stays signed in.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const [session, sidebar, controls] = await Promise.all([
    sessionState(),
    servedPane("sidebar"),
    servedControls(),
  ]);
  if (session.kind === "unavailable") return <SessionUnavailable />;
  if (session.kind === "signed-out") return <LoginRedirect stale={session.stale} />;
  return (
    <DashboardFrame account={session.account} initialSidebar={sidebar} initialControls={controls}>
      {children}
    </DashboardFrame>
  );
}
