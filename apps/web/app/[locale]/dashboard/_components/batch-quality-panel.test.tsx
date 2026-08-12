import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BatchQualityPanel } from "./batch-quality-panel";
import { renderWithIntl } from "@/test/render";
import validationReceipt from "../../../../../../fixtures/provider/v1/provider-batch-validation-receipt.json";

function receiptFixture(): Record<string, unknown> {
  return structuredClone(validationReceipt);
}

function counts(receipt: Record<string, unknown>): Record<string, unknown> {
  return receipt.counts as Record<string, unknown>;
}

function response(body: unknown, ok = true): Response {
  return { ok, json: vi.fn().mockResolvedValue(body) } as unknown as Response;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("BatchQualityPanel", () => {
  it("renders loading before a complete, current receipt with accessible dimensions", async () => {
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
    renderWithIntl(<BatchQualityPanel />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading latest batch quality");
    resolveFetch?.(response(receiptFixture()));

    const panel = await screen.findByRole("region", {
      name: "Batch input is current and complete",
    });
    expect(panel).toHaveAttribute("data-quality-status", "complete");
    expect(panel).toHaveTextContent("1 of 1 covered");
    expect(panel).toHaveTextContent("Accepted");
    expect(panel).toHaveTextContent("Available");
    expect(panel).toHaveTextContent("Complete");
    expect(panel).toHaveTextContent("Fresh");
    expect(panel).toHaveTextContent("No validation findings were reported");
    expect(panel).not.toHaveTextContent("00000000-0000-4000-8000-000000000000");
    expect(panel).not.toHaveTextContent("fx:eur-usd");
  });

  it.each([
    {
      name: "partial",
      mutate(receipt: Record<string, unknown>) {
        receipt.completeness = "partial";
        receipt.finding_codes = ["BAR_GAP", "PARTIAL_BATCH"];
        counts(receipt).findings = 2;
      },
      status: "partial",
      title: "Batch input is incomplete or has findings",
      stateLabel: "Partial",
      finding: "A one-minute bar is missing",
    },
    {
      name: "stale",
      mutate(receipt: Record<string, unknown>) {
        receipt.freshness = "stale";
        receipt.finding_codes = ["STALE_BATCH"];
        counts(receipt).findings = 1;
      },
      status: "stale",
      title: "Batch input is not current",
      stateLabel: "Stale",
      finding: "Batch observations are stale",
    },
    {
      name: "rejected",
      mutate(receipt: Record<string, unknown>) {
        receipt.validation = "rejected";
        receipt.availability = "unavailable";
        receipt.completeness = "empty";
        receipt.freshness = "not_applicable";
        receipt.instrument_ids = [];
        receipt.finding_codes = ["SCHEMA_INVALID"];
        counts(receipt).covered_instruments = 0;
        counts(receipt).normalized_bars = 0;
        counts(receipt).findings = 1;
      },
      status: "rejected",
      title: "Batch input was not accepted",
      stateLabel: "Rejected",
      finding: "Input does not match the supported schema",
    },
    {
      name: "quarantined",
      mutate(receipt: Record<string, unknown>) {
        receipt.validation = "quarantined";
        receipt.availability = "unavailable";
        receipt.completeness = "empty";
        receipt.freshness = "not_applicable";
        receipt.instrument_ids = [];
        receipt.finding_codes = ["LICENSING_RESTRICTED"];
        counts(receipt).covered_instruments = 0;
        counts(receipt).normalized_bars = 0;
        counts(receipt).findings = 1;
      },
      status: "rejected",
      title: "Batch input was not accepted",
      stateLabel: "Quarantined",
      finding: "Licensing restrictions prevent use",
    },
    {
      name: "unavailable",
      mutate(receipt: Record<string, unknown>) {
        receipt.availability = "unavailable";
        receipt.completeness = "empty";
        receipt.freshness = "not_applicable";
        receipt.instrument_ids = [];
        receipt.finding_codes = ["SOURCE_UNAVAILABLE"];
        counts(receipt).covered_instruments = 0;
        counts(receipt).normalized_bars = 0;
        counts(receipt).findings = 1;
      },
      status: "unavailable",
      title: "Batch input is unavailable",
      stateLabel: "Unavailable",
      finding: "Source observations are unavailable",
    },
    {
      name: "empty",
      mutate(receipt: Record<string, unknown>) {
        receipt.completeness = "empty";
        receipt.freshness = "not_applicable";
        receipt.instrument_ids = [];
        counts(receipt).covered_instruments = 0;
        counts(receipt).normalized_bars = 0;
      },
      status: "empty",
      title: "Batch input has no usable coverage",
      stateLabel: "Empty",
      finding: "No validation findings were reported",
    },
  ])("renders $name as a non-healthy receipt with guidance and findings", async (testCase) => {
    const receipt = receiptFixture();
    testCase.mutate(receipt);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(receipt)));
    renderWithIntl(<BatchQualityPanel />);

    const panel = await screen.findByRole("region", { name: testCase.title });
    expect(panel).toHaveAttribute("data-quality-status", testCase.status);
    expect(panel).toHaveTextContent(testCase.stateLabel);
    expect(panel).toHaveTextContent(testCase.finding);
    expect(panel).not.toHaveTextContent("Current and complete");
    expect(within(panel).getAllByText(/review|retry|wait|do not treat/i).length).toBeGreaterThan(0);
  });

  it.each([
    ["network failure", () => Promise.reject(new TypeError("offline"))],
    ["non-success response", () => Promise.resolve(response({}, false))],
  ])("keeps the route failure separate and retries after %s", async (_name, failedFetch) => {
    const user = userEvent.setup();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(failedFetch)
      .mockResolvedValueOnce(response(receiptFixture()));
    vi.stubGlobal("fetch", fetchMock);
    renderWithIntl(<BatchQualityPanel />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Batch quality is unavailable");
    const retry = within(alert).getByRole("button", { name: "Retry batch validation" });
    retry.focus();
    await user.click(retry);

    await screen.findByRole("region", { name: "Batch input is current and complete" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "invalid JSON",
      {
        ok: true,
        json: vi.fn().mockRejectedValue(new SyntaxError("invalid JSON")),
      } as unknown as Response,
    ],
    ["invalid receipt", response({ schema_version: "1.0.0" })],
  ])("rejects %s without rendering receipt values", async (_name, invalidResponse) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(invalidResponse));
    renderWithIntl(<BatchQualityPanel />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Batch quality could not be verified");
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Retry batch validation" })).toBeVisible();
  });

  it("keeps retry focus when a repeated request fails", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({}, false)));
    renderWithIntl(<BatchQualityPanel />);

    const retry = await screen.findByRole("button", { name: "Retry batch validation" });
    retry.focus();
    await user.click(retry);
    await waitFor(() => {
      expect(retry).toHaveFocus();
    });
  });

  it("aborts the active request when the panel unmounts", () => {
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        requestSignal = init?.signal ?? undefined;
        return new Promise<Response>(() => undefined);
      }),
    );
    const { unmount } = renderWithIntl(<BatchQualityPanel />);

    expect(requestSignal?.aborted).toBe(false);
    unmount();
    expect(requestSignal?.aborted).toBe(true);
  });
});
