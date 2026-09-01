import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "@/paraglide/runtime.js";

import { AdminInvite, AdminSummary, AdminToolbar } from "./admin-controls";

describe("admin controls", () => {
  beforeEach(() => overwriteGetLocale(() => "en"));

  it("calculates the total summary and filters from summary cards", () => {
    const setStatus = vi.fn();
    render(
      <AdminSummary
        counts={{ waiting: 2, invited: 3, accepted: 4, rejected: 1 }}
        status="all"
        setStatus={setStatus}
      />,
    );

    expect(screen.getByRole("button", { name: "10 Total" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "2 Waiting" }));
    expect(setStatus).toHaveBeenCalledWith("waiting");
  });

  it("submits the member invitation form", () => {
    const sendInvite = vi.fn().mockResolvedValue(true);
    render(
      <AdminInvite
        email="member@example.com"
        error=""
        state="idle"
        setEmail={vi.fn()}
        sendInvite={sendInvite}
      />,
    );

    fireEvent.submit(screen.getByRole("textbox", { name: "Email" }).closest("form")!);
    expect(sendInvite).toHaveBeenCalledOnce();
  });

  it("opens search and invitation controls and exports the active view", async () => {
    const exportCsv = vi.fn().mockResolvedValue(undefined);
    const setSearch = vi.fn();
    render(
      <AdminToolbar
        search=""
        setSearch={setSearch}
        exporting={false}
        exportCsv={exportCsv}
        invitation={{
          email: "",
          error: "",
          state: "idle",
          setEmail: vi.fn(),
          sendInvite: vi.fn().mockResolvedValue(false),
          reset: vi.fn(),
        }}
      />,
    );

    const searchButton = screen.getByRole("button", { name: "Search" });
    fireEvent.click(searchButton);
    const searchInput = screen.getByRole("textbox", { name: "Search waitlist" });
    expect(searchInput).toBeVisible();
    expect(searchInput.closest("[role='dialog']")).toHaveClass("border-[var(--waitlist-invited)]");

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(exportCsv).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByRole("dialog", { name: "Invite someone" })).toBeVisible();
  });
});
