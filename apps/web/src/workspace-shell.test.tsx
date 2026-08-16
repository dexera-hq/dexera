import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { overwriteGetLocale } from "./paraglide/runtime.js";

const useAccessMock = vi.hoisted(() => vi.fn());
const useReducedMotionMock = vi.hoisted(() => vi.fn(() => false));
const signOutMock = vi.hoisted(() => vi.fn());
const updateUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/access-context", () => ({ useAccess: useAccessMock }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: useReducedMotionMock,
}));
vi.mock("@/components/turnstile", () => ({
  Turnstile: () => <div data-testid="turnstile" />,
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: { email: vi.fn(), social: vi.fn() },
    signUp: { email: vi.fn() },
    signOut: signOutMock,
    updateUser: updateUserMock,
  },
}));

function renderRoute(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

function mockMatchMedia(narrow = false) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: narrow && query === "(max-width: 767px)",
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

function mockActiveUser(role: "member" | "admin" = "member") {
  const refresh = vi.fn().mockResolvedValue(undefined);
  useAccessMock.mockReturnValue({
    loading: false,
    waitlistEnabled: true,
    user: {
      id: `${role}-1`,
      name: role === "admin" ? "Admin User" : "Member",
      email: `${role}@example.com`,
      role,
      accessStatus: "active",
      locale: "en",
    },
    refresh,
  });
  return refresh;
}

describe("workspace shell", () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useReducedMotionMock.mockReturnValue(false);
    signOutMock.mockResolvedValue({ data: null, error: null });
    updateUserMock.mockResolvedValue({ data: null, error: null });
    overwriteGetLocale(() => "en");
    window.localStorage.clear();
    mockMatchMedia();
    useAccessMock.mockReturnValue({
      loading: false,
      waitlistEnabled: true,
      user: null,
      refresh: vi.fn(),
    });
  });

  it("redirects active members from the access gate into the app", async () => {
    mockActiveUser();
    renderRoute("/");

    expect(
      await screen.findByRole("complementary", { name: "Workspace navigation" }),
    ).toHaveAttribute("data-collapsed", "false");
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("member@example.com")).toBeInTheDocument();
    expect(document.querySelector("#workspace-content")).toBeEmptyDOMElement();
    expect(screen.queryByText("Waitlist access")).not.toBeInTheDocument();
  });

  it("shows the admin destination only to administrators", () => {
    mockActiveUser("admin");
    renderRoute("/app");

    expect(screen.getByRole("link", { name: "Waitlist access" })).toHaveAttribute(
      "href",
      "/admin/waitlist",
    );
  });

  it("keeps the workspace shell around the waitlist admin content", () => {
    mockActiveUser("admin");
    renderRoute("/admin/waitlist");

    expect(screen.getByRole("complementary", { name: "Workspace navigation" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Waitlist access" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Waitlist access" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("button", { name: "Log out" })).not.toBeInTheDocument();
  });

  it("persists manual sidebar collapse and expands from the logo", () => {
    mockActiveUser();
    renderRoute("/app");
    const sidebar = screen.getByRole("complementary", { name: "Workspace navigation" });

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(sidebar).toHaveAttribute("data-collapsed", "true");
    expect(window.localStorage.getItem("dexera.sidebar.collapsed")).toBe("true");
    expect(screen.getByRole("link", { name: "Home" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Wallet Tracker" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Notifications" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(sidebar).toHaveAttribute("data-collapsed", "false");
    expect(window.localStorage.getItem("dexera.sidebar.collapsed")).toBe("false");
  });

  it("starts collapsed on a narrow viewport without a saved preference", () => {
    mockMatchMedia(true);
    mockActiveUser();
    renderRoute("/app");

    expect(screen.getByRole("complementary", { name: "Workspace navigation" })).toHaveAttribute(
      "data-collapsed",
      "true",
    );
  });

  it("opens the account disclosure and starts a locale update", async () => {
    updateUserMock.mockReturnValue(new Promise(() => undefined));
    mockActiveUser();
    renderRoute("/app");

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByRole("menu", { name: "Account menu" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Language" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "French" }));

    await waitFor(() => expect(updateUserMock).toHaveBeenCalledWith({ locale: "fr" }));
  });

  it("keeps the language menu available when a locale update fails", async () => {
    updateUserMock.mockResolvedValue({ data: null, error: { message: "request failed" } });
    const refresh = mockActiveUser();
    renderRoute("/app");

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Language" }));
    const frenchOption = screen.getByRole("menuitemradio", { name: "French" });
    fireEvent.click(frenchOption);

    await waitFor(() => expect(frenchOption).toBeEnabled());
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole("menu", { name: "Account menu" })).toBeInTheDocument();
  });

  it("closes the account menu with Escape and signs out from it", async () => {
    const refresh = mockActiveUser();
    renderRoute("/app");
    const trigger = screen.getByRole("button", { name: "Account menu" });

    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Account menu" })).not.toBeInTheDocument();

    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Log out" }));
    await waitFor(() => expect(signOutMock).toHaveBeenCalledOnce());
    expect(refresh).toHaveBeenCalledOnce();
  });
});
