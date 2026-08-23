import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "@/paraglide/runtime.js";
import { TestQueryProvider } from "@/test/query";

import { AdminPage } from "./admin-page";

const { createInvitationMock, getAdminWaitlistMock, inviteWaitlistEntryMock } = vi.hoisted(() => ({
  createInvitationMock: vi.fn(),
  getAdminWaitlistMock: vi.fn(),
  inviteWaitlistEntryMock: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  isCommittedEmailError: () => false,
  applicationApi: {
    createInvitation: createInvitationMock,
    getAdminWaitlist: getAdminWaitlistMock,
    inviteWaitlistEntry: inviteWaitlistEntryMock,
  },
}));

describe("AdminPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    overwriteGetLocale(() => "en");
    getAdminWaitlistMock.mockResolvedValue({
      items: [],
      counts: { waiting: 2, invited: 1, accepted: 1, rejected: 0 },
      nextCursor: null,
    });
    createInvitationMock.mockResolvedValue({ success: true });
    inviteWaitlistEntryMock.mockResolvedValue({ success: true });
  });

  it("loads the Pencil summary and sends member-only direct invitations", async () => {
    render(
      <TestQueryProvider>
        <AdminPage />
      </TestQueryProvider>,
    );

    expect(await screen.findByRole("button", { name: "4 Total" })).toBeVisible();
    fireEvent.change(screen.getByRole("textbox", { name: "Invite someone" }), {
      target: { value: "member@example.com" },
    });
    fireEvent.submit(screen.getByRole("textbox", { name: "Invite someone" }).closest("form")!);

    await waitFor(() => {
      expect(createInvitationMock).toHaveBeenCalledWith({
        email: "member@example.com",
        locale: "en",
      });
    });
    await waitFor(() => {
      expect(getAdminWaitlistMock).toHaveBeenCalledTimes(2);
    });
  });

  it("shows compact inline validation for an invalid invitation email", () => {
    render(
      <TestQueryProvider>
        <AdminPage />
      </TestQueryProvider>,
    );

    fireEvent.submit(screen.getByRole("textbox", { name: "Invite someone" }).closest("form")!);

    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email address.");
    expect(screen.getByRole("textbox", { name: "Invite someone" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("runs bulk requests concurrently and reloads once after partial failure", async () => {
    const items = [
      {
        id: "waiting",
        email: "waiting@example.com",
        status: "waiting",
        locale: "en",
        createdAt: "2026-08-20T10:00:00.000Z",
        invitation: null,
        user: null,
      },
      {
        id: "rejected",
        email: "rejected@example.com",
        status: "rejected",
        locale: "en",
        createdAt: "2026-08-19T10:00:00.000Z",
        invitation: null,
        user: null,
      },
    ];
    getAdminWaitlistMock.mockResolvedValue({
      items,
      counts: { waiting: 1, rejected: 1 },
      nextCursor: null,
    });
    inviteWaitlistEntryMock.mockImplementation((id: string) =>
      id === "rejected" ? Promise.reject(new Error("failed")) : Promise.resolve({ success: true }),
    );
    render(
      <TestQueryProvider>
        <AdminPage />
      </TestQueryProvider>,
    );

    await screen.findByText("waiting@example.com");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all visible rows" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: /Bulk actions/ }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByRole("menuitem", { name: /Send invitation/ }));

    expect(
      await screen.findByText("1 completed, 0 saved without email, 0 skipped, 1 failed."),
    ).toBeVisible();
    expect(getAdminWaitlistMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("checkbox", { name: "Select all visible rows" })).toHaveAttribute(
      "data-state",
      "unchecked",
    );
  });
});
