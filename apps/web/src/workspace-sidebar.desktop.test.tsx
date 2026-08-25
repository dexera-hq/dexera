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

    await waitFor(() => expect(appMocks.signOut).toHaveBeenCalledOnce());
    expect(appMocks.refresh).not.toHaveBeenCalled();
  });

  it("renders expanded content immediately when reduced motion is requested", async () => {
    appMocks.useReducedMotion.mockReturnValue(true);
    renderApp();

    expect((await screen.findByText("Complete your market setup")).closest("[style]")).toHaveStyle({
      opacity: "1",
    });
  });
});
