import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "@/components/patterns/empty-state";
import { MetricCard } from "@/components/patterns/metric-card";
import { StatusBadge } from "@/components/patterns/status-badge";

describe("Dexera product patterns", () => {
  it("communicates all research states without relying on color", () => {
    const { rerender } = render(<StatusBadge status="stale" />);
    expect(screen.getByText("Stale")).toBeVisible();

    rerender(<StatusBadge status="unavailable" />);
    expect(screen.getByText("Unavailable")).toBeVisible();

    rerender(<StatusBadge status="insufficient_data" />);
    expect(screen.getByText("Insufficient data")).toBeVisible();
  });

  it("renders metric and explicit empty/error semantics", () => {
    const { rerender } = render(
      <MetricCard label="Fresh coverage" value="11 / 16" detail="3 delayed" />,
    );
    expect(screen.getByText("Fresh coverage")).toBeInTheDocument();
    expect(screen.getByText("11 / 16")).toBeInTheDocument();

    rerender(<EmptyState kind="error" />);
    expect(screen.getByRole("alert")).toHaveTextContent("could not be prepared");

    rerender(<EmptyState kind="insufficient" />);
    expect(screen.getByRole("status")).toHaveTextContent("Insufficient data");
  });
});
