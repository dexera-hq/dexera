import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { MotionProvider } from "./components/motion-provider";
import { AccessProvider } from "./lib/access-context";
import { apiUrl } from "./lib/api";
import { getLocale, localizeHref } from "./lib/i18n";
import { WaitlistPage } from "./pages/waitlist-page";

import "@fontsource/barlow-condensed/700.css";
import "@fontsource/barlow-condensed/800.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/inter";

import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./styles.css";

const root = document.querySelector<HTMLDivElement>("#root");
if (!root) throw new Error("Root element not found");

async function authenticatedDestination() {
  try {
    const response = await fetch(`${apiUrl}/access/me`, { credentials: "include" });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      session: { user: { accessStatus: "active" | "revoked" } } | null;
    };
    if (!body.session) return null;
    return body.session.user.accessStatus === "active" ? "/app" : "/access-denied";
  } catch {
    return null;
  }
}

const destination = await authenticatedDestination();
if (destination) {
  window.location.replace(localizeHref(destination));
} else {
  hydrateRoot(
    root,
    <StrictMode>
      <BrowserRouter basename={`/${getLocale()}`}>
        <AccessProvider>
          <MotionProvider>
            <WaitlistPage />
          </MotionProvider>
        </AccessProvider>
      </BrowserRouter>
    </StrictMode>,
  );
}
