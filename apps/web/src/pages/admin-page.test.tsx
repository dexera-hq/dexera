import type { AdminWaitlistRow } from "@dexera/contracts";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "@/components/toast-provider";
import { ApplicationServicesProvider } from "@/lib/application-services";
import { overwriteGetLocale } from "@/paraglide/runtime.js";
import { createTestApplicationServices } from "@/test/application-services";
import { TestQueryProvider } from "@/test/query";

import { AdminPage } from "./admin-page";

const testServices = createTestApplicationServices();
const createInvitationMock = testServices.api.createInvitation;
const getAdminWaitlistMock = testServices.api.getAdminWaitlist;
const inviteWaitlistEntryMock = testServices.api.inviteWaitlistEntry;
const invitationResponse = {
  success: true as const,
  invitation: {
    id: "invitation-id",
    email: "member@example.com",
    role: "member" as const,
    locale: "en" as const,
    expiresAt: "2026-08-30T12:00:00.000Z",
  },
};

function renderAdmin() {
  return render(
    <ApplicationServicesProvider services={testServices.services}>
      <TestQueryProvider>
        <ToastProvider>
          <AdminPage />
        </ToastProvider>
      </TestQueryProvider>
    </ApplicationServicesProvider>,
  );
}

describe("AdminPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    overwriteGetLocale(() => "en");
    getAdminWaitlistMock.mockResolvedValue({
      items: [],
      counts: { waiting: 2, invited: 1, accepted: 1, rejected: 0 },
      nextCursor: null,
    });
    createInvitationMock.mockResolvedValue(invitationResponse);
    inviteWaitlistEntryMock.mockResolvedValue(invitationResponse);
  });

  it("loads the Pencil summary and sends member-only direct invitations", async () => {
    renderAdmin();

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
    renderAdmin();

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
        updatedAt: "2026-08-20T10:00:00.000Z",
        invitedAt: null,
        acceptedAt: null,
        rejectedAt: null,
        actedByUserId: null,
        invitation: null,
        user: null,
      },
      {
        id: "rejected",
        email: "rejected@example.com",
        status: "rejected",
        locale: "en",
        createdAt: "2026-08-19T10:00:00.000Z",
        updatedAt: "2026-08-19T10:00:00.000Z",
        invitedAt: null,
        acceptedAt: null,
        rejectedAt: "2026-08-19T11:00:00.000Z",
        actedByUserId: "admin-1",
        invitation: null,
        user: null,
      },
    ] satisfies AdminWaitlistRow[];
    getAdminWaitlistMock.mockResolvedValue({
      items,
      counts: { waiting: 1, rejected: 1 },
      nextCursor: null,
    });
    inviteWaitlistEntryMock.mockImplementation((id: string) =>
      id === "rejected" ? Promise.reject(new Error("failed")) : Promise.resolve(invitationResponse),
    );
    renderAdmin();

    await screen.findByText("waiting@example.com");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all visible rows" }));
    fireEvent.click(screen.getByRole("button", { name: /Bulk actions/ }));
    fireEvent.click(screen.getAllByRole("button", { name: "Send invitation" }).at(-1)!);

    expect(await screen.findByRole("status")).toHaveTextContent(
      "1 completed, 0 saved without email, 0 skipped, 1 failed.",
    );
    expect(getAdminWaitlistMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("checkbox", { name: "Select all visible rows" })).toHaveAttribute(
      "data-state",
      "unchecked",
    );
  });
});
