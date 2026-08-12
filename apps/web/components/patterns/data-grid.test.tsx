import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DataGrid, type DataGridColumn } from "@/components/patterns/data-grid";
import { renderWithIntl } from "@/test/render";

interface Row {
  id: string;
  value: number;
}

const rows: Row[] = Array.from({ length: 7 }, (_, index) => ({
  id: `PAIR/${String(index + 1).padStart(2, "0")}`,
  value: 7 - index,
}));

const columns: DataGridColumn<Row>[] = [
  {
    id: "pair",
    header: "Pair",
    accessor: (row) => row.id,
    sortValue: (row) => row.id,
    hideable: false,
  },
  {
    id: "value",
    header: "Value",
    accessor: (row) => row.value,
    sortValue: (row) => row.value,
    align: "end",
  },
];

afterEach(cleanup);

describe("DataGrid", () => {
  it("supports sorting, selection, pagination, filtering, and activation", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    renderWithIntl(
      <DataGrid
        ariaLabel="Fixture grid"
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        onRowActivate={onActivate}
      />,
    );

    const valueHeader = screen.getByRole("columnheader", { name: /value/i });
    await user.click(screen.getByRole("button", { name: "Sort by Value" }));
    expect(valueHeader).toHaveAttribute("aria-sort", "descending");
    await user.click(screen.getByRole("button", { name: "Sort by Value" }));
    expect(valueHeader).toHaveAttribute("aria-sort", "ascending");

    const rowCheckbox = screen.getByRole("checkbox", { name: "Select PAIR/07" });
    rowCheckbox.focus();
    await user.keyboard(" ");
    expect(rowCheckbox).toBeChecked();
    expect(onActivate).not.toHaveBeenCalled();
    expect(screen.getByText(/1 selected/)).toBeVisible();

    const firstRow = screen.getByLabelText("Open details for PAIR/07");
    firstRow.focus();
    await user.keyboard("{Enter}");
    expect(onActivate).toHaveBeenCalledWith(expect.objectContaining({ id: "PAIR/07" }));

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("2/2")).toBeVisible();
  });

  it("opens the column visibility menu and toggles hideable columns", async () => {
    const user = userEvent.setup();
    const { container } = renderWithIntl(
      <DataGrid
        ariaLabel="Fixture grid"
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
      />,
    );

    await user.click(within(container).getByRole("button", { name: "Columns" }));
    const valueOption = await screen.findByRole("menuitemcheckbox", { name: "Value" });
    expect(valueOption).toHaveAttribute("aria-checked", "true");

    await user.click(valueOption);
    await waitFor(() => {
      expect(screen.queryByRole("columnheader", { name: /value/i })).not.toBeInTheDocument();
    });
  });

  it("renders deterministic blocking and filtered-empty states", () => {
    const { rerender } = renderWithIntl(
      <DataGrid
        ariaLabel="Fixture grid"
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        scenario="loading"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Loading fixture context");

    rerender(
      <DataGrid
        ariaLabel="Fixture grid"
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        filterText="not-present"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("No pairs match");
  });

  it("supports a non-selectable catalog presentation", () => {
    renderWithIntl(
      <DataGrid
        ariaLabel="Catalog grid"
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        selectable={false}
      />,
    );

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByText("7 pairs")).toBeVisible();
  });
});
