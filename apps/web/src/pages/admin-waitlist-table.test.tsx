import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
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

type TableProps = React.ComponentProps<typeof AdminWaitlistTable>;

function TableHarness(props: Omit<TableProps, "selectedIds" | "setSelectedIds">) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  return (
    <AdminWaitlistTable {...props} selectedIds={selectedIds} setSelectedIds={setSelectedIds} />
  );
}

function defaultProps(overrides: Partial<TableProps> = {}) {
  return {
    rows,
    loading: false,
    busyIds: new Set<string>(),
    nextCursor: null,
    loadMore: vi.fn().mockResolvedValue(undefined),
    action: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } satisfies Omit<TableProps, "selectedIds" | "setSelectedIds">;
}

function renderTable(overrides: Partial<TableProps> = {}) {
  return render(<TableHarness {...defaultProps(overrides)} />);
}

describe("AdminWaitlistTable", () => {
  beforeEach(() => overwriteGetLocale(() => "en"));

  it("sorts by joined date and maintains accessible selection state", () => {
    renderTable();

    const joinedSort = screen.getByRole("button", { name: "Joined" });
    fireEvent.click(joinedSort);
    fireEvent.click(joinedSort);
    let bodyRows = screen.getAllByRole("row").slice(1);
    expect(within(bodyRows[0]!).getByText("alpha@example.com")).toBeVisible();

    fireEvent.click(screen.getByRole("checkbox", { name: "Select row 1" }));
    expect(screen.getByRole("checkbox", { name: "Select all visible rows" })).toHaveAttribute(
      "data-state",
      "indeterminate",
    );
    bodyRows = screen.getAllByRole("row").slice(1);
    expect(bodyRows[0]).toHaveAttribute("data-state", "selected");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all visible rows" }));
    expect(screen.getByRole("checkbox", { name: "Select all visible rows" })).toHaveAttribute(
      "data-state",
      "checked",
    );
  });

  it("exposes eligible row actions from the compact menu", () => {
    renderTable();

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Open actions for beta@example.com" }),
      { button: 0, ctrlKey: false },
    );

    expect(screen.getByRole("menuitem", { name: "Send invitation" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Reject" })).toBeVisible();
  });

  it("loads the next cursor when scrolling near the end", () => {
    const loadMore = vi.fn().mockResolvedValue(undefined);
    const { container } = renderTable({ nextCursor: "next-page", loadMore });
    const viewport = container.querySelector<HTMLElement>("section > .overflow-auto");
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
    const { rerender } = render(<TableHarness {...defaultProps({ rows: [], loading: true })} />);
    expect(screen.getByText("Loading").closest("td")).toHaveClass("rounded-b-[9px]");

    rerender(<TableHarness {...defaultProps({ rows: [], loading: false })} />);
    expect(screen.getByText("No waitlist entries match this view.").closest("td")).toHaveClass(
      "rounded-b-[9px]",
    );
  });
});
