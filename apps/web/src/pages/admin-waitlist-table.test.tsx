import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "@/paraglide/runtime.js";

import type { WaitlistRow } from "./admin-types";
import { AdminWaitlistTable } from "./admin-waitlist-table";

const rows: WaitlistRow[] = [
  {
    id: "row-b",
    email: "beta@example.com",
    status: "waiting",
    locale: "en",
    createdAt: "2026-08-20T10:00:00.000Z",
    invitation: null,
    user: null,
  },
  {
    id: "row-a",
    email: "alpha@example.com",
    status: "accepted",
    locale: "fr",
    createdAt: "2026-08-21T10:00:00.000Z",
    invitation: null,
    user: {
      id: "user-a",
      email: "alpha@example.com",
      role: "member",
      accessStatus: "active",
      locale: "fr",
    },
  },
];

function renderTable(overrides: Partial<React.ComponentProps<typeof AdminWaitlistTable>> = {}) {
  return render(
    <AdminWaitlistTable
      rows={rows}
      loading={false}
      busyId={null}
      nextCursor={null}
      loadMore={vi.fn()}
      action={vi.fn().mockResolvedValue(undefined)}
      {...overrides}
    />,
  );
}

describe("AdminWaitlistTable", () => {
  beforeEach(() => overwriteGetLocale(() => "en"));

  it("sorts rows and maintains accessible selection state", () => {
    renderTable();

    fireEvent.click(screen.getByRole("button", { name: "Email" }));
    let bodyRows = screen.getAllByRole("row").slice(1);
    expect(within(bodyRows[0]!).getByText("alpha@example.com")).toBeVisible();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select row 1" }));
    expect(screen.getByRole("checkbox", { name: "Select all visible rows" })).toHaveAttribute(
      "data-state",
      "indeterminate",
    );
    expect(screen.getByText("1 SELECTED")).toBeVisible();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all visible rows" }));
    expect(screen.getByText("2 SELECTED")).toBeVisible();
  });

  it("loads the next cursor when scrolling near the end", () => {
    const loadMore = vi.fn().mockResolvedValue(undefined);
    const { container } = renderTable({ nextCursor: "next-page", loadMore });
    const viewport = container.querySelector<HTMLElement>(".overflow-auto");
    expect(viewport).not.toBeNull();
    Object.defineProperties(viewport!, {
      clientHeight: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 800 },
      scrollTop: { configurable: true, value: 300 },
    });

    fireEvent.scroll(viewport!);

    expect(loadMore).toHaveBeenCalledWith("next-page");
  });

  it("renders loading and empty states", () => {
    const { rerender } = renderTable({ rows: [], loading: true });
    expect(screen.getByText("LOADING")).toBeVisible();

    rerender(
      <AdminWaitlistTable
        rows={[]}
        loading={false}
        busyId={null}
        nextCursor={null}
        loadMore={vi.fn()}
        action={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(screen.getByText("No waitlist entries match this view.")).toBeVisible();
  });
});
