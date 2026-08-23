import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { MotionProvider } from "./components/motion-provider";
import { accessSessionQueryOptions } from "./lib/access-queries";
import { getLocale, localizeHref } from "./lib/i18n";
import { createQueryClient } from "./lib/query-client";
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

const queryClient = createQueryClient();

async function authenticatedDestination() {
  try {
    const access = await queryClient.fetchQuery(accessSessionQueryOptions());
    if (!access.session) return null;
    return access.session.user.accessStatus === "active" ? "/app" : "/access-denied";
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
      <QueryClientProvider client={queryClient}>
        <BrowserRouter basename={`/${getLocale()}`}>
          <MotionProvider>
            <WaitlistPage />
          </MotionProvider>
        </BrowserRouter>
        <ReactQueryDevtools initialIsOpen={false} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
