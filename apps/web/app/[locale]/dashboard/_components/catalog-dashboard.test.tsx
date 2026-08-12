import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CatalogDashboard } from "./catalog-dashboard";
import { renderWithIntl } from "@/test/render";
import { FX_INSTRUMENT_CATALOG } from "../../../../../../contracts/generated/typescript/contracts";

function catalogFixture(): Record<string, unknown> {
  return structuredClone(FX_INSTRUMENT_CATALOG);
}

function mixedCatalog(): Record<string, unknown> {
  const catalog = catalogFixture();
  const entries = catalog.instruments as Record<string, unknown>[];
  const supported = entries[0];
  const excluded = entries[1];
  const unavailable = entries[2];
  if (!supported || !excluded || !unavailable) {
    throw new RangeError("Mixed catalog test entries are missing");
  }
  supported.availability = { state: "enabled" };
  excluded.availability = {
    state: "intentionally_excluded",
    reason: "data_quality_not_approved",
  };
  unavailable.availability = { state: "unavailable", reason: "coverage_unverified" };
  return catalog;
}

function response(body: unknown, ok = true): Response {
  return { ok, json: vi.fn().mockResolvedValue(body) } as unknown as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CatalogDashboard", () => {
  it("renders loading, mixed availability, policy meaning, search empty, and keyboard sorting", async () => {
    const user = userEvent.setup();
    let resolveFetch: ((value: Response) => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );
    const { container } = renderWithIntl(<CatalogDashboard />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading instrument catalog");
    resolveFetch?.(response(mixedCatalog()));

    const table = await screen.findByRole("table", { name: "FX instrument availability catalog" });
    expect(screen.getByText(/fresh through 2 minutes/i)).toBeVisible();
    expect(container.querySelectorAll('[data-availability="enabled"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-availability="intentionally_excluded"]')).toHaveLength(
      1,
    );
    expect(container.querySelectorAll('[data-availability="unavailable"]')).toHaveLength(4);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();

    const supportedRow = screen.getByText("AUD/CAD").closest("tr");
    const excludedRow = screen.getByText("AUD/CHF").closest("tr");
    expect(supportedRow).toHaveTextContent("Supported");
    expect(excludedRow).toHaveTextContent("Excluded");
    expect(excludedRow).not.toHaveTextContent(/live|current/i);

    const pairHeader = within(table).getByRole("columnheader", { name: /pair/i });
    expect(pairHeader).toHaveAttribute("aria-sort", "ascending");
    const sortPair = within(table).getByRole("button", { name: "Sort by Pair" });
    sortPair.focus();
    await user.keyboard("{Enter}");
    expect(pairHeader).toHaveAttribute("aria-sort", "descending");

    await user.type(screen.getByRole("searchbox", { name: "Search instrument catalog" }), "none");
    expect(
      screen.getByText("No pairs match these filters").closest('[role="status"]'),
    ).toBeVisible();
  });

  it.each([
    ["network failure", () => Promise.reject(new TypeError("offline"))],
    ["non-success response", () => Promise.resolve(response({}, false))],
  ])("shows API-unavailable state for %s and retries successfully", async (_name, failedFetch) => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(failedFetch)
      .mockResolvedValueOnce(response(catalogFixture()));
    vi.stubGlobal("fetch", fetchMock);
    renderWithIntl(<CatalogDashboard />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Instrument catalog is unavailable");
    const retry = within(alert).getByRole("button", { name: "Retry" });
    retry.focus();
    await user.click(retry);
    await screen.findByRole("table", { name: "FX instrument availability catalog" });
    expect(fetchMock.mock.calls.filter(([input]) => input === "/api/v1/catalog")).toHaveLength(2);
  });

  it.each([
    [
      "invalid JSON",
      {
        ok: true,
        json: vi.fn().mockRejectedValue(new SyntaxError("invalid JSON")),
      } as unknown as Response,
    ],
    ["contract-invalid JSON", response({ schema_version: "1.0.0", instruments: [] })],
  ])("rejects %s without rendering catalog rows", async (_name, invalidResponse) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(invalidResponse));
    renderWithIntl(<CatalogDashboard />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("could not be verified");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("keeps retry focus when the repeated request still fails", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({}, false)));
    renderWithIntl(<CatalogDashboard />);

    const retry = await screen.findByRole("button", { name: "Retry" });
    retry.focus();
    await user.click(retry);
    await waitFor(() => {
      expect(retry).toHaveFocus();
    });
  });

  it("keeps the catalog usable when batch validation is unavailable", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        if (input === "/api/v1/catalog") {
          return Promise.resolve(response(catalogFixture()));
        }
        if (input === "/api/v1/batch-validation") {
          return Promise.resolve(response({}, false));
        }
        return Promise.reject(new TypeError("Unexpected request"));
      }),
    );
    renderWithIntl(<CatalogDashboard />);

    const table = await screen.findByRole("table", { name: "FX instrument availability catalog" });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Batch quality is unavailable");

    const pairHeader = within(table).getByRole("columnheader", { name: /pair/i });
    await user.click(within(table).getByRole("button", { name: "Sort by Pair" }));
    expect(pairHeader).toHaveAttribute("aria-sort", "descending");
    await user.type(screen.getByRole("searchbox", { name: "Search instrument catalog" }), "EUR");
    expect(screen.getByText("EUR/USD")).toBeVisible();
  });
});
