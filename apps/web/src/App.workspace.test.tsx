import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { mockActiveUser, renderApp, setupAppTest } from "./test/app-harness";

describe("workspace application routes", () => {
  beforeEach(setupAppTest);

  it("renders the protected app inside the workspace sidebar", async () => {
    mockActiveUser();
    renderApp("/app");

    expect(
      await screen.findByRole("complementary", { name: "Workspace navigation" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Market Pulse" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByText("Complete your market setup")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Access admin" })).not.toBeInTheDocument();

    expect(document.querySelector("[data-slot='sidebar-wrapper']")).toHaveStyle({
      "--sidebar-width-icon": "5.75rem",
    });
    const workspaceContent = screen.getByRole("main");
    expect(workspaceContent).toHaveClass(
      "h-dvh",
      "bg-[var(--workspace-chrome)]",
      "md:peer-data-[variant=inset]:m-0",
      "md:peer-data-[variant=inset]:rounded-none",
      "md:peer-data-[variant=inset]:shadow-none",
    );
    expect(document.querySelector("[data-slot='workspace-route-content']")).toHaveClass(
      "bg-background",
      "md:rounded-tl-xl",
    );
  });

  it("renders the admin waitlist inside the workspace for administrators", async () => {
    mockActiveUser("admin");
    renderApp("/app/admin");

    const pageTitle = await screen.findByRole("heading", { name: "Waitlist access", level: 1 });
    expect(pageTitle.closest("header")).toHaveAccessibleName("Workspace toolbar");
    expect(screen.getByRole("complementary", { name: "Workspace navigation" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Access admin" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps members out of the admin waitlist", async () => {
    mockActiveUser();
    renderApp("/app/admin");

    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Waitlist access" })).not.toBeInTheDocument(),
    );
  });

  it("removes the previous admin waitlist route", async () => {
    mockActiveUser("admin");
    renderApp("/admin/waitlist");

    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Waitlist access" })).not.toBeInTheDocument(),
    );
  });
});
