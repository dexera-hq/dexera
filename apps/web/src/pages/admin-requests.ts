import type { Dispatch, SetStateAction } from "react";

import { applicationApi } from "@/lib/api";

import type { AdminActionRequest } from "./admin-types";

export async function executeAdminRequest(request: AdminActionRequest) {
  switch (request.operation) {
    case "invite":
      await applicationApi.inviteWaitlistEntry(request.id);
      break;
    case "reject":
      await applicationApi.rejectWaitlistEntry(request.id);
      break;
    case "reopen":
      await applicationApi.reopenWaitlistEntry(request.id);
      break;
    case "resend":
      await applicationApi.resendInvitation(request.id);
      break;
    case "revoke-invitation":
      await applicationApi.revokeInvitation(request.id);
      break;
    case "update-access":
      await applicationApi.updateUserAccess(request.id, { status: request.status });
      break;
  }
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
