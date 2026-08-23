export const testPassword = "e2e-secure-password";

export type Locale = "en" | "fr";
export type AccessRole = "admin" | "member";
export type AccessStatus = "active" | "revoked";
export type WaitlistStatus = "waiting" | "invited" | "accepted" | "rejected";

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
