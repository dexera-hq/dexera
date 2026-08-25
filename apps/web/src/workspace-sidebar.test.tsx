import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { overwriteGetLocale } from "./paraglide/runtime.js";
import { TestQueryProvider } from "./test/query";

const useAccessMock = vi.hoisted(() => vi.fn());
const useReducedMotionMock = vi.hoisted(() => vi.fn(() => false));
const signOutMock = vi.hoisted(() => vi.fn());
const refreshMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/access-context", () => ({ useAccess: useAccessMock }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: useReducedMotionMock,
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { social: vi.fn() },
    signUp: { email: vi.fn() },
    signOut: signOutMock,
  },
  authClientWithoutRedirect: { signIn: { email: vi.fn() } },
}));

function renderApp(path = "/app") {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </TestQueryProvider>,
  );
}

function mockViewport(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes("max-width: 767px") && width < 768,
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

function mockUser(role: "admin" | "member" = "member") {
  useAccessMock.mockReturnValue({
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
    refresh: refreshMock,
  });
}

describe("workspace sidebar", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    overwriteGetLocale(() => "en");
    mockViewport(1024);
    mockUser();
    useReducedMotionMock.mockReturnValue(false);
    signOutMock.mockResolvedValue({ data: null, error: null });
    refreshMock.mockResolvedValue(undefined);
  });

  it("collapses, persists the preference, exposes tooltips, and expands from the logo", async () => {
    renderApp();
    const sidebar = await screen.findByRole("complementary", { name: "Workspace navigation" });
    const sidebarState = sidebar.closest("[data-slot='sidebar']");
    const marketPulseIcon = screen
      .getByRole("button", { name: "Market Pulse" })
      .querySelector("svg");

    expect(marketPulseIcon).toHaveClass("size-4!");

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(sidebarState).toHaveAttribute("data-state", "collapsed");
    expect(window.localStorage.getItem("dexera.sidebar.collapsed")).toBe("true");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveClass("mx-auto");
    expect(marketPulseIcon).toHaveClass("size-4!");
    fireEvent.focus(screen.getByRole("button", { name: "Market Pulse" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Market Pulse");

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(sidebarState).toHaveAttribute("data-state", "expanded");
    expect(window.localStorage.getItem("dexera.sidebar.collapsed")).toBe("false");
  });

  it("expands and focuses market search with the command shortcut", async () => {
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Collapse sidebar" }));

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search markets" })).toHaveFocus(),
    );
  });

  it("animates the Markets category when collapsing and expanding", async () => {
    renderApp();

    await screen.findByRole("complementary", { name: "Workspace navigation" });
    expect(document.querySelector("[data-slot='scroll-area']")).toHaveClass(
      "[&_[data-slot=scroll-area-scrollbar]]:w-2",
    );
    expect(
      screen.getByRole("region", { name: "Complete your market setup" }).previousElementSibling,
    ).toHaveClass("min-h-6");

    fireEvent.click(screen.getByRole("button", { name: "Collapse Markets" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Stocks" })).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Expand Markets" }));
    expect(await screen.findByRole("button", { name: "Stocks" })).toBeInTheDocument();
  });

  it("centers the search control in the collapsed sidebar", async () => {
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Collapse sidebar" }));

    expect(screen.getByRole("button", { name: "Search markets" })).toHaveClass("mx-auto");
  });

  it("aligns the desktop sidebar separator with the workspace topbar", async () => {
    renderApp();

    await screen.findByRole("complementary", { name: "Workspace navigation" });
    expect(document.querySelector("[data-slot='workspace-sidebar-topbar']")).toHaveClass(
      "h-(--workspace-topbar-height)",
    );
    expect(screen.getByRole("banner", { name: "Workspace toolbar" })).toHaveClass(
      "h-(--workspace-topbar-height)",
    );
  });

  it("signs out without using the legacy access refresh", async () => {
    renderApp();

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(signOutMock).toHaveBeenCalledOnce());
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("opens and closes the shadcn mobile sheet", async () => {
    mockViewport(640);
    renderApp();

    fireEvent.click(await screen.findByRole("button", { name: "Open workspace navigation" }));
    expect(await screen.findByRole("dialog", { name: "Workspace navigation" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Workspace navigation" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("closes the mobile sheet when navigating to access admin", async () => {
    mockViewport(640);
    mockUser("admin");
    renderApp();

    fireEvent.click(await screen.findByRole("button", { name: "Open workspace navigation" }));
    fireEvent.click(await screen.findByRole("link", { name: "Access admin" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Workspace navigation" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("renders expanded content immediately when reduced motion is requested", async () => {
    useReducedMotionMock.mockReturnValue(true);
    renderApp();

    expect((await screen.findByText("Complete your market setup")).closest("[style]")).toHaveStyle({
      opacity: "1",
    });
  });
});
