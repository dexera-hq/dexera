import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { CryptoPage } from "./crypto-page";
import { SAMPLE_ASSETS } from "./crypto-sample-data";

function renderPage() {
  return render(<CryptoPage />);
}

describe("crypto page", () => {
  beforeEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it("names the data as illustrative rather than presenting it as market data", () => {
    renderPage();
    expect(screen.getByText(/sample data/i)).toBeInTheDocument();
    expect(screen.getByText(/are not market data/i)).toBeInTheDocument();
  });

  it("lists every sample asset with a price and a signed change", () => {
    const { container } = renderPage();
    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(SAMPLE_ASSETS.length);

    const bitcoin = screen.getByText("Bitcoin").closest("tr")!;
    expect(within(bitcoin).getByText(/\$64,812\.40/)).toBeInTheDocument();
    expect(within(bitcoin).getByText(/^\+2\.41%$/)).toBeInTheDocument();

    const dogecoin = screen.getByText("Dogecoin").closest("tr")!;
    // A fall must read as a fall without relying on colour alone.
    expect(within(dogecoin).getByText(/^-4\.36%$/)).toBeInTheDocument();
  });

  it("follows an asset and keeps it after a remount", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /add solana to watchlist/i }));
    expect(
      screen.getByRole("button", { name: /remove solana from watchlist/i }),
    ).toBeInTheDocument();

    cleanup();
    renderPage();
    expect(
      screen.getByRole("button", { name: /remove solana from watchlist/i }),
    ).toBeInTheDocument();
  });

  it("says why the watchlist is empty instead of showing a blank table", () => {
    const { container } = renderPage();
    fireEvent.click(screen.getByRole("tab", { name: /watchlist/i }));

    expect(container.querySelector("tbody")).toBeNull();
    expect(screen.getByText(/star an asset to follow it here/i)).toBeInTheDocument();
  });

  it("narrows the table from the search box", () => {
    const { container } = renderPage();
    fireEvent.change(screen.getByPlaceholderText(/bitcoin, btc/i), { target: { value: "sol" } });

    const rows = container.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(1);
    expect(screen.getByText("Solana")).toBeInTheDocument();
  });

  it("draws a sparkline per row without a charting library", () => {
    const { container } = renderPage();
    const sparklines = container.querySelectorAll("tbody svg polyline");
    expect(sparklines).toHaveLength(SAMPLE_ASSETS.length);
  });
});
