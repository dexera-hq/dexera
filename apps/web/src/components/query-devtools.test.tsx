import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { QueryDevtools } from "./query-devtools";

vi.mock("@tanstack/react-query-devtools", () => ({
  ReactQueryDevtools: () => <div data-testid="query-devtools" />,
}));

it("loads Query Devtools dynamically in the development test environment", async () => {
  render(<QueryDevtools />);

  expect(await screen.findByTestId("query-devtools")).toBeInTheDocument();
});
