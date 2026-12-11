import { redirect } from "next/navigation";
import { WaitlistPage } from "@/features/waitlist/waitlist-page";
import { landingRedirect } from "@/lib/login";
import { sessionToken } from "@/lib/server/session";

/**
 * The landing page, or the dashboard for someone holding a session cookie. Only the cookie's
 * presence is checked: no API request on a public page. The dashboard checks the session, and
 * one the API refuses goes to sign in with its cookie cleared (ADR 0025).
 */
export default async function HomeRoute() {
  const target = landingRedirect(Boolean(await sessionToken()));
  if (target) redirect(target);
  return <WaitlistPage />;
}
