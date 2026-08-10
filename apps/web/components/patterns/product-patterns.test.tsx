import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EmptyState } from "@/components/patterns/empty-state";
import { FxExplorerSettings } from "@/components/patterns/fx-explorer-settings";
import { useFxMarketColumns } from "@/components/patterns/fx-market-columns";
import { MarketOverview } from "@/components/patterns/market-overview";
import { MetricCard } from "@/components/patterns/metric-card";
import { StatusBadge } from "@/components/patterns/status-badge";
import { ToastProvider } from "@/components/ui/toast";
import { renderHookWithIntl, renderWithIntl } from "@/test/render";

describe("Dexera product patterns", () => {
  it("communicates all research states without relying on color", () => {
    const { rerender } = renderWithIntl(<StatusBadge status="stale" />);
    expect(screen.getByText("Stale")).toBeVisible();

    rerender(<StatusBadge status="unavailable" />);
    expect(screen.getByText("Unavailable")).toBeVisible();

    rerender(<StatusBadge status="insufficient_data" />);
    expect(screen.getByText("Insufficient data")).toBeVisible();
  });

  it("renders metric and explicit empty/error semantics", () => {
    const { rerender } = renderWithIntl(
      <MetricCard label="Fresh coverage" value="11 / 16" detail="3 delayed" />,
    );
    expect(screen.getByText("Fresh coverage")).toBeInTheDocument();
    expect(screen.getByText("11 / 16")).toBeInTheDocument();

    rerender(<EmptyState kind="error" />);
    expect(screen.getByRole("alert")).toHaveTextContent("could not be prepared");

    rerender(<EmptyState kind="insufficient" />);
    expect(screen.getByRole("status")).toHaveTextContent("Insufficient data");
  });

  it("maps the compact switch state to compact table density", async () => {
    const user = userEvent.setup();
    const onDensityChange = vi.fn();
    const { rerender } = renderWithIntl(
      <FxExplorerSettings
        density="compact"
        autoRefresh
        scenario="ready"
        onDensityChange={onDensityChange}
        onAutoRefreshChange={vi.fn()}
        onScenarioChange={vi.fn()}
      />,
    );

    const compactSwitch = screen.getByRole("switch", { name: "Compact" });
    expect(compactSwitch).toBeChecked();
    await user.click(compactSwitch);
    expect(onDensityChange).toHaveBeenCalledWith("comfortable");

    rerender(
      <FxExplorerSettings
        density="comfortable"
        autoRefresh
        scenario="ready"
        onDensityChange={onDensityChange}
        onAutoRefreshChange={vi.fn()}
        onScenarioChange={vi.fn()}
      />,
    );
    expect(compactSwitch).not.toBeChecked();
  });

  it("derives freshness metrics from the deterministic fixture", () => {
    renderWithIntl(
      <ToastProvider>
        <MarketOverview onPreviewError={vi.fn()} />
      </ToastProvider>,
    );

    const freshnessCard = screen.getByText("Fresh coverage").closest("article");
    expect(freshnessCard).toHaveTextContent("10 / 16");
    expect(freshnessCard).toHaveTextContent("2 delayed");
  });

  it("keeps freshness visible in the FX market grid", () => {
    const { result } = renderHookWithIntl(() => useFxMarketColumns(vi.fn()));
    expect(result.current.find((column) => column.id === "freshness")).toMatchObject({
      hideable: false,
    });
  });
});
