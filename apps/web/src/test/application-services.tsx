import { vi } from "vitest";

import type {
  ApplicationApi,
  ApplicationServices,
  AuthenticationServices,
} from "@/lib/application-services";

function unexpectedCall(name: string) {
  return new Error(`Unexpected test service call: ${name}`);
}

export function createTestApplicationServices() {
  const api = {
    getAccessConfig: vi
      .fn<ApplicationApi["getAccessConfig"]>()
      .mockRejectedValue(unexpectedCall("getAccessConfig")),
    getAccessSession: vi
      .fn<ApplicationApi["getAccessSession"]>()
      .mockRejectedValue(unexpectedCall("getAccessSession")),
    joinWaitlist: vi
      .fn<ApplicationApi["joinWaitlist"]>()
      .mockRejectedValue(unexpectedCall("joinWaitlist")),
    inspectInvitation: vi
      .fn<ApplicationApi["inspectInvitation"]>()
      .mockRejectedValue(unexpectedCall("inspectInvitation")),
    getAdminWaitlist: vi
      .fn<ApplicationApi["getAdminWaitlist"]>()
      .mockRejectedValue(unexpectedCall("getAdminWaitlist")),
    exportAdminWaitlist: vi
      .fn<ApplicationApi["exportAdminWaitlist"]>()
      .mockRejectedValue(unexpectedCall("exportAdminWaitlist")),
    createInvitation: vi
      .fn<ApplicationApi["createInvitation"]>()
      .mockRejectedValue(unexpectedCall("createInvitation")),
    inviteWaitlistEntry: vi
      .fn<ApplicationApi["inviteWaitlistEntry"]>()
      .mockRejectedValue(unexpectedCall("inviteWaitlistEntry")),
    rejectWaitlistEntry: vi
      .fn<ApplicationApi["rejectWaitlistEntry"]>()
      .mockRejectedValue(unexpectedCall("rejectWaitlistEntry")),
    reopenWaitlistEntry: vi
      .fn<ApplicationApi["reopenWaitlistEntry"]>()
      .mockRejectedValue(unexpectedCall("reopenWaitlistEntry")),
    resendInvitation: vi
      .fn<ApplicationApi["resendInvitation"]>()
      .mockRejectedValue(unexpectedCall("resendInvitation")),
    revokeInvitation: vi
      .fn<ApplicationApi["revokeInvitation"]>()
      .mockRejectedValue(unexpectedCall("revokeInvitation")),
    updateUserAccess: vi
      .fn<ApplicationApi["updateUserAccess"]>()
      .mockRejectedValue(unexpectedCall("updateUserAccess")),
  } satisfies ApplicationApi;

  const authentication = {
    requestPasswordReset: vi
      .fn<AuthenticationServices["requestPasswordReset"]>()
      .mockRejectedValue(unexpectedCall("requestPasswordReset")),
    resetPassword: vi
      .fn<AuthenticationServices["resetPassword"]>()
      .mockRejectedValue(unexpectedCall("resetPassword")),
    signInEmail: vi
      .fn<AuthenticationServices["signInEmail"]>()
      .mockRejectedValue(unexpectedCall("signInEmail")),
    signInSocial: vi
      .fn<AuthenticationServices["signInSocial"]>()
      .mockRejectedValue(unexpectedCall("signInSocial")),
    signUpEmail: vi
      .fn<AuthenticationServices["signUpEmail"]>()
      .mockRejectedValue(unexpectedCall("signUpEmail")),
    signOut: vi
      .fn<AuthenticationServices["signOut"]>()
      .mockRejectedValue(unexpectedCall("signOut")),
  } satisfies AuthenticationServices;

  const services = {
    api,
    authentication,
    Turnstile: () => <div data-testid="turnstile" />,
  } satisfies ApplicationServices;

  return { api, authentication, services };
}
