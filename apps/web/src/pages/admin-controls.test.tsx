import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "@/paraglide/runtime.js";

import { AdminInvite, AdminSummary, AdminToolbar } from "./admin-controls";
import type { WaitlistRow } from "./admin-types";

const waitingRow: WaitlistRow = {
  id: "waiting",
  email: "waiting@example.com",
  status: "waiting",
  locale: "en",
  createdAt: "2026-08-20T10:00:00.000Z",
  invitation: null,
  user: null,
};

const rejectedRow: WaitlistRow = {
  ...waitingRow,
  id: "rejected",
  email: "rejected@example.com",
  status: "rejected",
};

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

  it("submits the compact member invitation form", () => {
    const sendInvite = vi.fn().mockResolvedValue(undefined);
    render(
      <AdminInvite
        email="member@example.com"
        error=""
        state="idle"
        setEmail={vi.fn()}
        sendInvite={sendInvite}
      />,
    );

    fireEvent.submit(screen.getByRole("textbox", { name: "Invite someone" }).closest("form")!);
    expect(sendInvite).toHaveBeenCalledOnce();
  });

  it("offers rejected filtering and confirms destructive bulk actions", () => {
    const setStatus = vi.fn();
    const bulkAction = vi.fn().mockResolvedValue(undefined);
    render(
      <AdminToolbar
        status="all"
        setStatus={setStatus}
        search=""
        setSearch={vi.fn()}
        selectedRows={[waitingRow, rejectedRow]}
        bulkAction={bulkAction}
        busyIds={new Set()}
      />,
    );

    fireEvent.pointerDown(screen.getByRole("button", { name: "Status" }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Rejected" }));
    expect(setStatus).toHaveBeenCalledWith("rejected");

    fireEvent.pointerDown(screen.getByRole("button", { name: /Bulk actions/ }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByRole("menuitem", { name: /Reject/ }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Reject for 1 eligible selected entries?",
    );
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(bulkAction).toHaveBeenCalledWith([waitingRow, rejectedRow], "reject");
  });
});
