import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { MotionProvider } from "./components/motion-provider";
import { QueryDevtools } from "./components/query-devtools";
import { AccessProvider } from "./lib/access-context";
import { getLocale } from "./lib/i18n";
import { redirectToPreferredLocale } from "./lib/locale-bootstrap";
import { createQueryClient } from "./lib/query-client";

import "./fonts.css";
import "./styles.css";

const root = document.querySelector<HTMLDivElement>("#root");

if (!root) {
  throw new Error("Root element not found");
}

const queryClient = createQueryClient();

if (!(await redirectToPreferredLocale(queryClient))) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter basename={`/${getLocale()}`}>
          <AccessProvider>
            <MotionProvider>
              <App />
            </MotionProvider>
          </AccessProvider>
        </BrowserRouter>
        <QueryDevtools />
      </QueryClientProvider>
    </StrictMode>,
  );
}
