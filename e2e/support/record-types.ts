import type { AccessRole, AccessStatus, Locale, WaitlistStatus } from "@dexera/contracts";

export type { AccessRole, AccessStatus, Locale, WaitlistStatus };

export const testPassword = "e2e-secure-password";

export type WaitlistFixture = {
  id: string;
  email: string;
  locale: Locale;
  status: WaitlistStatus;
};

export type UserFixture = {
  id: string;
  email: string;
  name: string;
  password: string;
  role: AccessRole;
  status: AccessStatus;
};
