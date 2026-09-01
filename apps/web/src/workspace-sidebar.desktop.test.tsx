import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { appMocks, mockActiveUser, renderApp, setupAppTest } from "./test/app-harness";

describe("desktop workspace sidebar", () => {
  beforeEach(() => {
    setupAppTest();
    mockActiveUser();
  });

  it("collapses, persists the preference, exposes tooltips, and expands from the logo", async () => {
    renderApp();
    const sidebar = await screen.findByRole("complementary", { name: "Workspace navigation" });
    const sidebarState = sidebar.closest("[data-slot='sidebar']");
    const marketPulse = screen.getByRole("button", { name: "Market Pulse" });
    const marketPulseIcon = marketPulse.querySelector("svg");

    expect(sidebar).toHaveClass("dark", "text-foreground");
    expect(sidebar.querySelectorAll("[data-slot='sidebar-group-label']")).toHaveLength(2);
    expect(marketPulseIcon).toHaveClass("size-4");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(sidebarState).toHaveAttribute("data-state", "collapsed");
    expect(sidebar.querySelectorAll("[data-slot='sidebar-group-label']")).toHaveLength(0);
    expect(window.localStorage.getItem("dexera.sidebar.collapsed")).toBe("true");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    expect(marketPulseIcon).toHaveClass("size-4");
    expect(document.querySelector("[data-slot='workspace-sidebar-topbar']")).toHaveClass(
      "justify-center",
    );
    const collapsedMarketPulse = screen.getByRole("button", { name: "Market Pulse" });
    expect(collapsedMarketPulse).toHaveClass("justify-center", "gap-0", "px-0", "rounded-lg");
    expect(collapsedMarketPulse.parentElement).toHaveClass("w-full", "min-w-0");
    expect(collapsedMarketPulse.querySelector("[data-slot='sidebar-menu-active']")).toHaveClass(
      "rounded-lg",
    );
    fireEvent.focus(collapsedMarketPulse);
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
      expect(screen.getByRole("combobox", { name: "Search markets" })).toHaveFocus(),
    );
  });

  it("animates the Markets category when collapsing and expanding", async () => {
    renderApp();

    await screen.findByRole("complementary", { name: "Workspace navigation" });
    const markets = screen.getByRole("button", { name: /^markets$/i });
    expect(markets).toHaveAttribute("data-slot", "sidebar-group-trigger");
    expect(markets).toHaveClass("text-[10px]", "uppercase", "tracking-[0.14em]");
    expect(markets.querySelectorAll("svg")).toHaveLength(1);
    expect(markets).toHaveAttribute("aria-expanded", "true");
    const stocks = screen.getByRole("button", { name: "Stocks" });
    expect(stocks).toHaveClass(
      "min-h-9",
      "gap-2.5",
      "rounded-lg",
      "px-3",
      "text-sm",
      "font-medium",
    );
    expect(stocks.querySelector("span[aria-hidden='true']")).toHaveClass("size-5");
    expect(stocks.closest("[data-slot='sidebar-menu-sub']")).not.toHaveClass("ml-5", "pl-3");

    fireEvent.click(markets);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Stocks" })).not.toBeInTheDocument(),
    );
    expect(markets).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(markets);
    expect(await screen.findByRole("button", { name: "Stocks" })).toBeInTheDocument();
  });

  it("styles collapsed search and expands the sidebar before opening results", async () => {
    renderApp();
    const sidebar = (
      await screen.findByRole("complementary", { name: "Workspace navigation" })
    ).closest("[data-slot='sidebar']");
    expect(await screen.findByText("⌘K", { selector: "kbd" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Search markets" })).toHaveClass(
      "[--search-trigger-stroke:var(--color-border)]",
      "hover:[--search-trigger-stroke:var(--color-border)]",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Collapse sidebar" }));

    expect(screen.getByRole("button", { name: "Search markets" })).toHaveClass(
      "justify-center",
      "bg-transparent",
    );
    expect(screen.queryByText("⌘K", { selector: "kbd" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Search markets" }));
    expect(sidebar).toHaveAttribute("data-state", "expanded");
    expect(await screen.findByRole("dialog", { name: "Search markets" })).toBeInTheDocument();
  });

  it("aligns the desktop sidebar separator with the workspace topbar", async () => {
    renderApp();

    const sidebar = await screen.findByRole("complementary", {
      name: "Workspace navigation",
    });
    expect(sidebar.querySelector("[data-slot='sidebar-panel']")).toHaveClass("w-[calc(100%-1rem)]");
    expect(sidebar.querySelector("[data-slot='sidebar-content']")).toHaveClass(
      "beui-sidebar-scrollbar",
    );
    expect(sidebar.querySelector("[data-slot='sidebar-header']")).toHaveClass("pt-0");
    expect(sidebar.querySelector("[data-slot='sidebar-footer']")).toHaveClass(
      "pb-[max(1rem,env(safe-area-inset-bottom))]",
    );
    expect(document.querySelector("[data-slot='workspace-sidebar-topbar']")).toHaveClass(
      "h-(--workspace-topbar-height)",
      "md:pb-2",
    );
    expect(screen.getByRole("banner", { name: "Workspace toolbar" })).toHaveClass(
      "h-(--workspace-topbar-height)",
    );
  });

  it("signs out without using the legacy access refresh", async () => {
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(appMocks.signOut).toHaveBeenCalledOnce());
    expect(appMocks.refresh).not.toHaveBeenCalled();
  });

  it("renders expanded content immediately when reduced motion is requested", async () => {
    appMocks.useReducedMotion.mockReturnValue(true);
    renderApp();

    expect(await screen.findByRole("region", { name: "Complete your market setup" })).toHaveClass(
      "shrink-0",
    );
    expect((await screen.findByText("Complete your market setup")).closest("[style]")).toHaveStyle({
      opacity: "1",
    });
  });
});
