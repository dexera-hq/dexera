import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { appMocks, mockActiveUser, renderApp, setupAppTest } from "./test/app-harness";

describe("desktop workspace sidebar", () => {
  beforeEach(() => {
    setupAppTest();
    mockActiveUser();
  });

  it("collapses from the topbar, persists the preference, and exposes tooltips", async () => {
    renderApp();
    const sidebar = await screen.findByRole("complementary", { name: "Workspace navigation" });
    const sidebarState = sidebar.closest("[data-slot='sidebar']");
    const marketPulse = screen.getByRole("button", { name: "Market Pulse" });
    const marketPulseIcon = marketPulse.querySelector("svg");

    expect(sidebar).toHaveClass("dark", "text-foreground");
    expect(sidebar.querySelectorAll("[data-slot='sidebar-group-label']")).toHaveLength(3);
    expect(marketPulseIcon).toHaveClass("size-4");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(sidebarState).toHaveAttribute("data-state", "collapsed");
    const collapsedGroupLabels = sidebar.querySelectorAll("[data-slot='sidebar-group-label']");
    expect(collapsedGroupLabels).toHaveLength(3);
    for (const label of collapsedGroupLabels) {
      expect(label).toHaveAttribute("aria-hidden", "true");
      expect(label).toHaveClass("opacity-0");
    }
    expect(window.localStorage.getItem("dexera.sidebar.collapsed")).toBe("true");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    expect(
      document.querySelector("[data-slot='workspace-sidebar-topbar'] button"),
    ).not.toBeInTheDocument();
    expect(sidebar.querySelector("img[src='/media/dexera-logo-blue.png']")).toHaveClass(
      "size-9",
      "max-w-none",
      "shrink-0",
    );
    expect(marketPulseIcon).toHaveClass("size-4");
    expect(document.querySelector("[data-slot='workspace-sidebar-topbar']")).not.toHaveClass(
      "justify-center",
    );
    const collapsedMarketPulse = screen.getByRole("button", { name: "Market Pulse" });
    expect(collapsedMarketPulse).toHaveClass("gap-2.5", "px-3", "rounded-xl");
    expect(collapsedMarketPulse).not.toHaveClass("justify-center", "gap-0", "px-0");
    expect(collapsedMarketPulse.querySelector("span[aria-hidden='true']")).not.toHaveClass(
      "absolute",
    );
    expect(collapsedMarketPulse.parentElement).toHaveClass("w-full", "min-w-0");
    expect(collapsedMarketPulse.querySelector("[data-slot='sidebar-menu-active']")).toHaveClass(
      "rounded-xl",
    );
    fireEvent.focus(collapsedMarketPulse);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Market Pulse");

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(sidebarState).toHaveAttribute("data-state", "expanded");
    expect(window.localStorage.getItem("dexera.sidebar.collapsed")).toBe("false");
  });

  it("opens and focuses the command palette without expanding the sidebar", async () => {
    renderApp();
    const sidebar = (
      await screen.findByRole("complementary", { name: "Workspace navigation" })
    ).closest("[data-slot='sidebar']");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    fireEvent.keyDown(window, { key: "k", metaKey: true });

    expect(await screen.findByRole("dialog", { name: "Search markets" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Search markets" })).toHaveFocus(),
    );
    expect(sidebar).toHaveAttribute("data-state", "collapsed");
  });

  it("renders Markets like the other groups and keeps its icons visible when collapsed", async () => {
    renderApp();

    const sidebar = await screen.findByRole("complementary", { name: "Workspace navigation" });
    const groupLabels = sidebar.querySelectorAll("[data-slot='sidebar-group-label']");
    expect(groupLabels).toHaveLength(3);
    expect(groupLabels.item(2)).toHaveTextContent("MARKETS");
    expect(screen.queryByRole("button", { name: /^markets$/i })).not.toBeInTheDocument();

    const stocks = screen.getByRole("button", { name: "Stocks" });
    expect(stocks).toHaveClass(
      "min-h-9",
      "gap-2.5",
      "rounded-xl",
      "px-3",
      "text-sm",
      "font-medium",
    );
    expect(stocks.querySelector("span[aria-hidden='true']")).toHaveClass("size-5");

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    for (const label of ["Stocks", "Forex", "Commodities"]) {
      const marketButton = screen.getByRole("button", { name: label });
      expect(marketButton).toBeVisible();
      expect(marketButton.querySelector("svg")).toHaveClass("size-4");
    }
    const crypto = screen.getByRole("link", { name: "Crypto" });
    expect(crypto).toBeVisible();
    expect(crypto).toHaveAttribute("href", "/en/app/crypto");
    expect(crypto.querySelector("svg")).toHaveClass("size-4");
    expect(groupLabels.item(2)).toHaveAttribute("aria-hidden", "true");
  });

  it("places notifications below a standard search item and opens the palette without expanding", async () => {
    renderApp();
    const sidebar = (
      await screen.findByRole("complementary", { name: "Workspace navigation" })
    ).closest("[data-slot='sidebar']");
    const search = screen.getByRole("button", { name: "Search markets" });
    const notifications = screen.getByRole("button", { name: "Notifications" });
    expect(search).toHaveClass(
      "min-h-9",
      "rounded-xl",
      "px-3",
      "text-muted-foreground",
      "hover:text-foreground",
    );
    expect(search).not.toHaveClass(
      "bg-background/60",
      "shadow-[inset_0_0_0_1px_var(--color-border)]",
    );
    expect(search.closest("[data-slot='sidebar-menu-item']")?.nextElementSibling).toBe(
      notifications.closest("[data-slot='sidebar-menu-item']"),
    );
    expect(notifications.className).toBe(search.className);
    fireEvent.click(await screen.findByRole("button", { name: "Collapse sidebar" }));

    expect(screen.getByRole("button", { name: "Search markets" })).toHaveClass("gap-2.5", "px-3");
    const collapsedSearchItem = screen
      .getByRole("button", { name: "Search markets" })
      .closest("[data-slot='sidebar-menu-item']");
    fireEvent.mouseEnter(collapsedSearchItem!);
    expect(collapsedSearchItem?.querySelector(".pointer-events-none.absolute")).toHaveStyle({
      left: "0px",
      right: "0px",
    });
    const collapsedNotificationsItem = screen
      .getByRole("button", { name: "Notifications" })
      .closest("[data-slot='sidebar-menu-item']");
    fireEvent.mouseEnter(collapsedNotificationsItem!);
    expect(
      collapsedNotificationsItem?.querySelector("div.pointer-events-none.absolute"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Search markets" }));
    expect(sidebar).toHaveAttribute("data-state", "collapsed");
    expect(await screen.findByRole("dialog", { name: "Search markets" })).toBeInTheDocument();
  });

  it("filters palette destinations and supports keyboard selection and escape", async () => {
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Search markets" }));
    const input = await screen.findByRole("combobox", { name: "Search markets" });

    expect(screen.getByRole("option", { name: "Market Pulse" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: /^Trending Now/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.change(input, { target: { value: "cryp" } });
    expect(screen.getByRole("option", { name: "Crypto" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Stocks" })).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search markets" })).not.toBeInTheDocument(),
    );

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: "Search markets" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close market search" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search markets" })).not.toBeInTheDocument(),
    );

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(await screen.findByRole("dialog", { name: "Search markets" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Search markets" })).not.toBeInTheDocument(),
    );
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
    expect(sidebar.querySelector("[data-slot='sidebar-header']")).toHaveClass("p-3", "pb-2");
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
    expect(document.querySelector("[data-slot='workspace-route-content']")).toHaveClass(
      "md:mr-2",
      "md:mb-2",
      "md:rounded-xl",
    );
  });

  it("signs out without using the legacy access refresh", async () => {
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "User profile for member" }));
    const profileDialog = await screen.findByRole("dialog", { name: "User profile for member" });
    expect(profileDialog).toHaveAttribute("data-side", "right");
    expect(profileDialog).toHaveClass(
      "dark",
      "w-[15.375rem]",
      "bg-card",
      "p-1.5",
      "text-foreground",
    );
    expect(profileDialog.closest("[data-morph-popover-portal]")).toBeInTheDocument();
    expect(document.querySelector("[data-popover-portal]")).not.toBeInTheDocument();
    const signOut = screen.getByRole("button", { name: "Sign out" });
    const marketPulse = screen.getByRole("button", { name: "Market Pulse" });
    expect(signOut).toHaveClass("min-h-9", "gap-2.5", "rounded-xl", "px-3");
    expect(marketPulse).toHaveClass("min-h-9", "gap-2.5", "rounded-xl", "px-3");
    const helpItem = screen
      .getByRole("button", { name: "Help Center" })
      .closest("[data-slot='profile-action-item']");
    const settingsItem = screen
      .getByRole("button", { name: "Settings" })
      .closest("[data-slot='profile-action-item']");
    fireEvent.mouseEnter(helpItem!);
    expect(helpItem?.querySelector(".pointer-events-none.h-full.w-full")).toBeInTheDocument();
    fireEvent.mouseEnter(settingsItem!);
    expect(helpItem?.querySelector(".pointer-events-none.h-full.w-full")).not.toBeInTheDocument();
    expect(settingsItem?.querySelector(".pointer-events-none.h-full.w-full")).toBeInTheDocument();
    fireEvent.click(signOut);

    await waitFor(() => expect(appMocks.signOut).toHaveBeenCalledOnce());
    expect(appMocks.refresh).not.toHaveBeenCalled();
  });

  it("keeps sidebar content mounted when reduced motion is requested", async () => {
    appMocks.useReducedMotion.mockReturnValue(true);
    renderApp();

    const sidebar = await screen.findByRole("complementary", { name: "Workspace navigation" });
    const logo = sidebar.querySelector("img[src='/media/dexera-logo-blue.png']");
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(logo).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Market Pulse" })).toBeInTheDocument();
    expect(sidebar.querySelectorAll("[data-slot='sidebar-group-label']")).toHaveLength(3);
    expect(screen.queryByText("Complete your market setup")).not.toBeInTheDocument();
  });
});
