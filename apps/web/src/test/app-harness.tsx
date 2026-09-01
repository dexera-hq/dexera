import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";

import { App } from "../App";
import { ToastProvider } from "../components/toast-provider";
import { AccessStateProvider, type AccessState } from "../lib/access-context";
import { ApplicationServicesProvider } from "../lib/application-services";
import { overwriteGetLocale } from "../paraglide/runtime.js";
import { createTestApplicationServices } from "./application-services";
import { TestQueryProvider } from "./query";

const testServices = createTestApplicationServices();
const mocks = {
  getAdminWaitlist: testServices.api.getAdminWaitlist,
  refresh: vi.fn(),
  requestPasswordReset: testServices.authentication.requestPasswordReset,
  resetPassword: testServices.authentication.resetPassword,
  signInSocial: testServices.authentication.signInSocial,
  signOut: testServices.authentication.signOut,
  useReducedMotion: vi.fn(() => false),
};

let accessState: AccessState;

export const appMocks = mocks;

export function renderApp(path = "/app") {
  return render(
    <ApplicationServicesProvider services={testServices.services}>
      <TestQueryProvider>
        <MemoryRouter initialEntries={[path]}>
          <AccessStateProvider value={accessState}>
            <ToastProvider>
              <App />
            </ToastProvider>
          </AccessStateProvider>
        </MemoryRouter>
      </TestQueryProvider>
    </ApplicationServicesProvider>,
  );
}

export function mockViewport(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches:
        (query === "(min-width: 1024px)" && width >= 1024) ||
        (query.includes("max-width: 767px") && width < 768) ||
        (query === "(prefers-reduced-motion: reduce)" && mocks.useReducedMotion()),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

export function mockAnonymousUser() {
  accessState = {
    loading: false,
    waitlistEnabled: true,
    user: null,
    refresh: mocks.refresh,
  };
}

export function mockActiveUser(role: "admin" | "member" = "member") {
  accessState = {
    loading: false,
    waitlistEnabled: true,
    user: {
      id: `${role}-1`,
      name: role,
      email: `${role}@example.com`,
      role,
      accessStatus: "active",
      locale: "en",
    },
    refresh: mocks.refresh,
  };
}

export function setupAppTest() {
  vi.restoreAllMocks();
  for (const mock of Object.values(mocks)) {
    mock.mockReset();
  }
  window.localStorage.clear();
  overwriteGetLocale(() => "en");
  mockViewport(1024);
  mockAnonymousUser();
  mocks.useReducedMotion.mockReturnValue(false);
  mocks.signInSocial.mockResolvedValue({
    data: { url: "https://accounts.google.com" },
    error: null,
  });
  mocks.requestPasswordReset.mockResolvedValue({ data: { status: true }, error: null });
  mocks.resetPassword.mockResolvedValue({ data: { status: true }, error: null });
  mocks.signOut.mockResolvedValue({ data: null, error: null });
  mocks.refresh.mockResolvedValue(undefined);
  mocks.getAdminWaitlist.mockResolvedValue({
    items: [],
    counts: {},
    total: 0,
    page: 1,
    pageSize: 25,
    pageCount: 0,
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
}
