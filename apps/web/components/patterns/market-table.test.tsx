import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { MarketTable } from "@/components/patterns/market-table";

describe("MarketTable", () => {
  it("exposes fixture provenance, observation time, non-color status, and sorting state", async () => {
    const user = userEvent.setup();
    render(<MarketTable />);

    expect(
      screen.getByRole("table", {
        name: /licensed-safe deterministic market snapshot fixtures/i,
      }),
    ).toBeVisible();
    expect(screen.getByRole("cell", { name: "EUR/USD" })).toBeVisible();
    expect(screen.getByText("2026-07-29T12:34:00.000Z")).toBeVisible();
    expect(screen.getByText("fixture · fixture:licensed-safe:synthetic-fx-v1")).toBeVisible();
    expect(screen.getByText("Fresh")).toBeVisible();

    const instrumentHeader = screen.getByRole("columnheader", { name: /instrument/i });
    expect(instrumentHeader).toHaveAttribute("aria-sort", "none");
    await user.click(screen.getByRole("button", { name: "Sort by Instrument" }));
    expect(instrumentHeader).toHaveAttribute("aria-sort", "ascending");
  });
});
