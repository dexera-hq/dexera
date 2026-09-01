import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { overwriteGetLocale } from "@/paraglide/runtime.js";

import { AdminPagination, paginationItems } from "./admin-pagination";

describe("admin pagination", () => {
  beforeEach(() => overwriteGetLocale(() => "en"));

  it("builds compact page windows with overflow markers", () => {
    expect(paginationItems(1, 3)).toEqual([1, 2, 3]);
    expect(paginationItems(6, 12)).toEqual([1, "ellipsis", 5, 6, 7, "ellipsis", 12]);
  });

  it("shows the record range and navigates available pages", () => {
    const setPage = vi.fn();
    render(
      <AdminPagination
        page={2}
        pageSize={25}
        pageCount={5}
        total={112}
        loading={false}
        setPage={setPage}
      />,
    );

    expect(screen.getByText("Showing 26–50 of 112")).toBeVisible();
    expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(setPage).toHaveBeenCalledWith(3);
  });
});
