import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { QueryDevtools } from "./query-devtools";

it("loads Query Devtools dynamically in the development test environment", async () => {
  render(
    <QueryDevtools
      loader={async () => ({ default: () => <div data-testid="query-devtools" /> })}
    />,
  );

  expect(await screen.findByTestId("query-devtools")).toBeInTheDocument();
});
