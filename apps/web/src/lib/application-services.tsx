import { createContext, type ComponentType, type ReactNode } from "react";

import type { TurnstileProps } from "@/components/turnstile";

import type { applicationApi } from "./api";
import type { authClient, authClientWithoutRedirect } from "./auth-client";

export type ApplicationApi = typeof applicationApi;

export type AuthenticationServices = {
  requestPasswordReset: typeof authClient.requestPasswordReset;
  resetPassword: typeof authClient.resetPassword;
  signInEmail: typeof authClientWithoutRedirect.signIn.email;
  signInSocial: typeof authClient.signIn.social;
  signUpEmail: typeof authClient.signUp.email;
  signOut: typeof authClient.signOut;
};

export type ApplicationServices = {
  api: ApplicationApi;
  authentication: AuthenticationServices;
  Turnstile: ComponentType<TurnstileProps>;
};

export const ApplicationServicesContext = createContext<ApplicationServices | null>(null);

export function ApplicationServicesProvider({
  children,
  services,
}: {
  children: ReactNode;
  services: ApplicationServices;
}) {
  return (
    <ApplicationServicesContext.Provider value={services}>
      {children}
    </ApplicationServicesContext.Provider>
  );
}
