import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "@/components/patterns/status-badge";
import { renderWithIntl } from "@/test/render";

describe("StatusBadge", () => {
  it("communicates stale and unavailable states without relying on color", () => {
    const { rerender } = renderWithIntl(<StatusBadge status="stale" />);
    expect(screen.getByText("Stale")).toBeVisible();

    rerender(<StatusBadge status="unavailable" />);
    expect(screen.getByText("Unavailable")).toBeVisible();
  });
});
