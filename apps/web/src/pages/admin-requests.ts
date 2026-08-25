import type { Dispatch, SetStateAction } from "react";

import { applicationApi } from "@/lib/api";
import type { ApplicationApi } from "@/lib/application-services";

import type { AdminActionRequest } from "./admin-types";

export async function executeAdminRequest(
  request: AdminActionRequest,
  api: ApplicationApi = applicationApi,
) {
  switch (request.operation) {
    case "invite":
      await api.inviteWaitlistEntry(request.id);
      break;
    case "reject":
      await api.rejectWaitlistEntry(request.id);
      break;
    case "reopen":
      await api.reopenWaitlistEntry(request.id);
      break;
    case "resend":
      await api.resendInvitation(request.id);
      break;
    case "revoke-invitation":
      await api.revokeInvitation(request.id);
      break;
    case "update-access":
      await api.updateUserAccess(request.id, { status: request.status });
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
