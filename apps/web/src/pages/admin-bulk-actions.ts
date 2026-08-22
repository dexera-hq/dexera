import {
  type AdminActionKind,
  type AdminActionRequest,
  getAdminActionRequest,
  type WaitlistRow,
} from "./admin-types";

export type AdminBulkResult = {
  success: number;
  skipped: number;
  failed: number;
  targetIds: string[];
};

export async function executeAdminBulkAction(
  rows: WaitlistRow[],
  kind: AdminActionKind,
  execute: (request: AdminActionRequest) => Promise<void>,
): Promise<AdminBulkResult> {
  const targets = rows.flatMap((row) => {
    const request = getAdminActionRequest(row, kind);
    return request ? [{ row, request }] : [];
  });
  const results = await Promise.allSettled(targets.map(({ request }) => execute(request)));
  const failed = results.filter((result) => result.status === "rejected").length;

  return {
    success: results.length - failed,
    skipped: rows.length - targets.length,
    failed,
    targetIds: targets.map(({ row }) => row.id),
  };
}
