import type { AdminWaitlistSortField, SortDirection } from "@dexera/contracts";
import type { Database } from "@dexera/db";

import { loadWaitlistPage } from "./admin-waitlist-service";

export async function exportWaitlistCsv({
  db,
  status,
  search,
  sortBy,
  sortDirection,
}: {
  db: Database;
  status?: string | undefined;
  search?: string | undefined;
  sortBy: AdminWaitlistSortField;
  sortDirection: SortDirection;
}) {
  const first = await loadWaitlistPage({
    db,
    status,
    search,
    page: 1,
    pageSize: 100,
    sortBy,
    sortDirection,
  });
  const rows = [...first.items];
  for (let page = 2; page <= first.pageCount; page += 1) {
    const next = await loadWaitlistPage({
      db,
      status,
      search,
      page,
      pageSize: 100,
      sortBy,
      sortDirection,
    });
    rows.push(...next.items);
  }

  const output = [
    ["name", "email", "joined_at", "status", "source", "access_state", "locale"],
    ...rows.map((row) => [
      row.user?.name ?? "",
      row.email,
      row.createdAt.toISOString(),
      row.status,
      row.source,
      row.accessState,
      row.locale,
    ]),
  ];
  return `\uFEFF${output.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

function csvCell(value: string) {
  const neutralized = /^[=+\-@]/u.test(value) ? `'${value}` : value;
  return `"${neutralized.replaceAll('"', '""')}"`;
}
