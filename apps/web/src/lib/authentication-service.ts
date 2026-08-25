import { useContext } from "react";

import { ApplicationServicesContext, type AuthenticationServices } from "./application-services";
import { authClient, authClientWithoutRedirect } from "./auth-client";

export const productionAuthenticationServices: AuthenticationServices = {
  requestPasswordReset: authClient.requestPasswordReset,
  resetPassword: authClient.resetPassword,
  signInEmail: authClientWithoutRedirect.signIn.email,
  signInSocial: authClient.signIn.social,
  signUpEmail: authClient.signUp.email,
  signOut: authClient.signOut,
};

export function useAuthenticationServices() {
  return useContext(ApplicationServicesContext)?.authentication ?? productionAuthenticationServices;
}
