import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "@/paraglide/runtime.js";

import type { SortState, WaitlistRow } from "./admin-types";
import { AdminWaitlistTable } from "./admin-waitlist-table";

const rows: WaitlistRow[] = [
  {
    id: "row-b",
    email: "beta@example.com",
    status: "waiting",
    source: "public_waitlist",
    accessState: "not_invited",
    locale: "en",
    createdAt: "2026-08-20T10:00:00.000Z",
    invitation: null,
    user: null,
  },
  {
    id: "row-a",
    email: "alpha@example.com",
    status: "accepted",
    source: "direct_invitation",
    accessState: "active",
    locale: "fr",
    createdAt: "2026-08-21T10:00:00.000Z",
    invitation: null,
    user: {
      id: "user-a",
      name: "Alpha Member",
      email: "alpha@example.com",
      image: null,
      role: "member",
      accessStatus: "active",
      locale: "fr",
    },
  },
];

type TableProps = React.ComponentProps<typeof AdminWaitlistTable>;

function TableHarness(
  props: Omit<TableProps, "selectedIds" | "setSelectedIds" | "sort" | "setSort">,
) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState>({ key: "createdAt", direction: "desc" });
  return (
    <AdminWaitlistTable
      {...props}
      selectedIds={selectedIds}
      setSelectedIds={setSelectedIds}
      sort={sort}
      setSort={setSort}
    />
  );
}

function defaultProps(overrides: Partial<TableProps> = {}) {
  return {
    rows,
    loading: false,
    busyIds: new Set<string>(),
    action: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } satisfies Omit<TableProps, "selectedIds" | "setSelectedIds" | "sort" | "setSort">;
}

function renderTable(overrides: Partial<TableProps> = {}) {
  return render(<TableHarness {...defaultProps(overrides)} />);
}

describe("AdminWaitlistTable", () => {
  beforeEach(() => overwriteGetLocale(() => "en"));

  it("exposes sortable headers and maintains accessible selection state", () => {
    const { container } = renderTable();

    const joinedSort = screen.getByRole("button", { name: "Joined" });
    fireEvent.click(joinedSort);
    expect(joinedSort.closest("th")).toHaveAttribute("aria-sort", "ascending");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select row 1" }));
    expect(screen.getByRole("checkbox", { name: "Select all visible rows" })).toHaveAttribute(
      "data-state",
      "indeterminate",
    );
    expect(screen.getAllByRole("row").slice(1)[0]).toHaveAttribute("data-state", "selected");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select all visible rows" }));
    expect(screen.getByRole("checkbox", { name: "Select all visible rows" })).toHaveAttribute(
      "data-state",
      "checked",
    );
    expect(container.querySelector("col[data-slot='table-leading-gutter']")).toHaveStyle({
      width: "24px",
    });
    expect(
      screen.getByRole("checkbox", { name: "Select all visible rows" }).closest("th")
        ?.previousElementSibling,
    ).toHaveAttribute("data-slot", "table-leading-gutter");
  });

  it("renders enriched person, source, access, and compact row actions", () => {
    renderTable();

    expect(screen.getByText("Alpha Member")).toBeVisible();
    expect(screen.getByText("Direct invitation")).toBeVisible();
    expect(screen.getByText("Active")).toBeVisible();
    const inviteAction = screen.getByRole("button", {
      name: "Send invitation: beta@example.com",
    });
    expect(inviteAction).toBeVisible();
    expect(screen.getByRole("button", { name: "Reject: beta@example.com" })).toBeVisible();

    const actionRow = inviteAction.closest("tr");
    if (!actionRow) throw new Error("Waitlist action row was not rendered");
    for (const cell of actionRow.querySelectorAll("td:not([aria-hidden])")) {
      expect(cell).toHaveClass("align-middle");
    }
  });

  it("uses deterministic initials for invalid and failed avatar images", () => {
    const registeredRow = rows[1];
    if (!registeredRow?.user) throw new Error("Registered waitlist fixture is missing");
    const invalidImageRows = [
      {
        ...registeredRow,
        user: { ...registeredRow.user, image: "https://images.example.com/avatar.png" },
      },
    ];
    const { container, rerender } = render(
      <TableHarness {...defaultProps({ rows: invalidImageRows })} />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("AM")).toBeVisible();

    const validImageRows = [
      {
        ...registeredRow,
        user: { ...registeredRow.user, image: "https://lh3.googleusercontent.com/avatar.png" },
      },
    ];
    rerender(<TableHarness {...defaultProps({ rows: validImageRows })} />);
    const image = container.querySelector("img");
    if (!image) throw new Error("Valid Google avatar was not rendered");
    fireEvent.error(image);
    expect(screen.getByText("AM")).toBeVisible();
  });

  it("renders loading and empty states", () => {
    const { rerender } = render(<TableHarness {...defaultProps({ rows: [], loading: true })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");

    rerender(<TableHarness {...defaultProps({ rows: [], loading: false })} />);
    expect(screen.getByText("No waitlist entries match this view.").closest("td")).toBeVisible();
  });
});
