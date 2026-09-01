import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { mockActiveUser, mockViewport, renderApp, setupAppTest } from "./test/app-harness";

describe("mobile workspace sidebar", () => {
  beforeEach(() => {
    setupAppTest();
    mockViewport(640);
    mockActiveUser();
  });

  it("opens and closes the BeUI mobile sidebar", async () => {
    renderApp();

    fireEvent.click(await screen.findByRole("button", { name: "Open workspace navigation" }));
    expect(await screen.findByRole("dialog", { name: "Workspace navigation" })).toHaveClass(
      "dark",
      "text-foreground",
    );

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Workspace navigation" }), {
      key: "Escape",
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Workspace navigation" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("closes the mobile sheet when navigating to access admin", async () => {
    mockActiveUser("admin");
    renderApp();

    fireEvent.click(await screen.findByRole("button", { name: "Open workspace navigation" }));
    fireEvent.click(await screen.findByRole("link", { name: "Access admin" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Workspace navigation" }),
      ).not.toBeInTheDocument(),
    );
  });
});
