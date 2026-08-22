import type { Dispatch, SetStateAction } from "react";

import { apiFetch } from "@/lib/api";

import type { AdminActionRequest } from "./admin-types";

export async function executeAdminRequest(request: AdminActionRequest) {
  await apiFetch(request.path, {
    method: request.method ?? "POST",
    ...(request.body ? { body: JSON.stringify(request.body) } : {}),
  });
}

export function updateBusyIds(
  setBusyIds: Dispatch<SetStateAction<Set<string>>>,
  ids: string[],
  busy: boolean,
) {
  setBusyIds((current) => {
    const next = new Set(current);
    for (const id of ids) {
      if (busy) next.add(id);
      else next.delete(id);
    }
    return next;
  });
}
