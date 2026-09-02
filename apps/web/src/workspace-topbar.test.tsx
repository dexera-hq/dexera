import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { WorkspaceLayout } from "./components/workspace-layout";
import { AccessStateProvider, type AccessState } from "./lib/access-context";
import { overwriteGetLocale } from "./paraglide/runtime.js";
import { TestQueryProvider } from "./test/query";

let accessState: AccessState;

function mockUser(name: string, email = "member@example.com") {
  accessState = {
    loading: false,
    waitlistEnabled: true,
    user: {
      id: "member-1",
      name,
      email,
      role: "member",
      accessStatus: "active",
      locale: "en",
    },
    refresh: vi.fn(),
  };
}

function renderWorkspace(path = "/app") {
  return render(
    <TestQueryProvider>
      <AccessStateProvider value={accessState}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<WorkspaceLayout />}>
              <Route path="/app" element={<h1>Workspace home</h1>} />
              <Route path="/app/admin" element={<h1>Workspace admin</h1>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AccessStateProvider>
    </TestQueryProvider>,
  );
}

describe("workspace topbar", () => {
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    overwriteGetLocale(() => "en");
    mockUser("Marcel Kargul");
  });

  it.each([
    ["/app", "Workspace home", "Market Pulse"],
    ["/app/admin", "Workspace admin", "Waitlist access"],
  ])("renders the page title above the protected route at %s", (path, routeHeading, pageTitle) => {
    renderWorkspace(path);

    const topbar = screen.getByRole("banner", { name: "Workspace toolbar" });
    expect(within(topbar).getByRole("heading", { name: pageTitle, level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: routeHeading })).toBeInTheDocument();
  });

  it("keeps the topbar focused on navigation and moves account chrome into the sidebar", () => {
    renderWorkspace();

    const topbar = screen.getByRole("banner", { name: "Workspace toolbar" });
    const sidebar = screen.getByRole("complementary", { name: "Workspace navigation" });
    const profile = within(sidebar).getByLabelText("User profile for Marcel Kargul");

    expect(topbar).toHaveClass(
      "dark",
      "bg-card",
      "text-foreground",
      "md:mt-2",
      "md:mr-2",
      "md:rounded-r-xl",
      "md:pb-2",
    );
    expect(within(topbar).queryByRole("button", { name: "Notifications" })).not.toBeInTheDocument();
    expect(
      within(topbar).queryByLabelText("User profile for Marcel Kargul"),
    ).not.toBeInTheDocument();
    expect(within(sidebar).getByRole("button", { name: "Notifications" })).toBeInTheDocument();
    expect(within(profile).getByText("MK")).toBeInTheDocument();
    expect(within(profile).getByText("Marcel Kargul")).toBeInTheDocument();
    expect(within(profile).getByText("member@example.com")).toBeInTheDocument();
    expect(within(topbar).getByRole("button", { name: "Collapse sidebar" })).not.toHaveClass(
      "md:hidden",
    );
    expect(
      within(topbar).getByRole("button", { name: "Collapse sidebar" }).querySelector("svg"),
    ).toBeInTheDocument();
  });

  it("aligns the sidebar trigger and title in one control row", () => {
    renderWorkspace();

    const topbar = screen.getByRole("banner", { name: "Workspace toolbar" });
    const controls = topbar.querySelector("[data-slot='workspace-topbar-controls']");
    const separator = topbar.querySelector("[data-slot='workspace-topbar-separator']");
    const trigger = within(topbar).getByRole("button", { name: "Collapse sidebar" });

    expect(controls).toHaveClass("h-10", "items-center");
    expect(separator).toHaveClass(
      "inset-x-0",
      "md:-left-2",
      "md:bg-[linear-gradient(to_right,var(--workspace-chrome)_0,var(--border)_2.5rem,var(--border)_100%)]",
    );
    expect(trigger).toHaveClass("size-10");
    expect(trigger).toHaveClass(
      "text-muted-foreground",
      "transition-colors",
      "hover:bg-muted",
      "hover:text-foreground",
    );
    expect(trigger).not.toHaveClass("border", "bg-background", "shadow-sm");
    expect(within(topbar).getByRole("heading", { name: "Market Pulse" })).toHaveClass("ml-3");
  });

  it("falls back to the email username when the display name is empty", () => {
    mockUser(" ", "fallback.user@example.com");
    renderWorkspace();

    const sidebar = screen.getByRole("complementary", { name: "Workspace navigation" });
    const profile = within(sidebar).getByLabelText("User profile for fallback.user@example.com");
    expect(within(profile).getByText("FU")).toBeInTheDocument();
    expect(within(profile).getAllByText("fallback.user@example.com")).toHaveLength(2);
  });
});
