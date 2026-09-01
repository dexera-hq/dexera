import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";

import { App } from "./App";
import { QueryDevtools } from "./components/query-devtools";
import { ToastProvider } from "./components/toast-provider";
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
            <ToastProvider>
              <App />
            </ToastProvider>
          </AccessProvider>
        </BrowserRouter>
        <QueryDevtools />
      </QueryClientProvider>
    </StrictMode>,
  );
}
