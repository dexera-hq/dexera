import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";

import { App } from "../App";
import { overwriteGetLocale } from "../paraglide/runtime.js";
import { TestQueryProvider } from "./query";

const mocks = vi.hoisted(() => ({
  getAdminWaitlist: vi.fn(),
  refresh: vi.fn(),
  signInSocial: vi.fn(),
  signOut: vi.fn(),
  useAccess: vi.fn(),
  useReducedMotion: vi.fn(() => false),
}));

export const appMocks = mocks;

vi.mock("@/lib/access-context", () => ({ useAccess: mocks.useAccess }));
vi.mock("@/lib/api", () => ({ applicationApi: { getAdminWaitlist: mocks.getAdminWaitlist } }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: mocks.useReducedMotion,
}));
vi.mock("@/components/turnstile", () => ({
  Turnstile: () => <div data-testid="turnstile" />,
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { social: mocks.signInSocial },
    signUp: { email: vi.fn() },
    signOut: mocks.signOut,
  },
  authClientWithoutRedirect: { signIn: { email: vi.fn() } },
}));

export function renderApp(path = "/app") {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </TestQueryProvider>,
  );
}

export function mockViewport(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches:
        (query === "(min-width: 1024px)" && width >= 1024) ||
        (query.includes("max-width: 767px") && width < 768),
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
  mocks.useAccess.mockReturnValue({
    loading: false,
    waitlistEnabled: true,
    user: null,
    refresh: mocks.refresh,
  });
}

export function mockActiveUser(role: "admin" | "member" = "member") {
  mocks.useAccess.mockReturnValue({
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
  });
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
  mocks.signOut.mockResolvedValue({ data: null, error: null });
  mocks.refresh.mockResolvedValue(undefined);
  mocks.getAdminWaitlist.mockResolvedValue({ items: [], counts: {}, nextCursor: null });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
}
