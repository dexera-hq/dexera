import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api";
import { authClient, authClientWithoutRedirect } from "@/lib/auth-client";
import { refreshAccessSession, resetAdminWaitlist } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";

export type Invitation = {
  valid: boolean;
  email?: string;
  role?: "member";
  locale?: "en" | "fr";
  expiresAt?: string;
};

export function useRegistrationRequests(invitationToken: string) {
  const queryClient = useQueryClient();
  const invitationQuery = useQuery({
    queryKey: queryKeys.invitations.inspect(invitationToken),
    queryFn: ({ signal }) =>
      apiFetch<Invitation>(`/invitations/inspect?token=${encodeURIComponent(invitationToken)}`, {
        signal,
      }),
    enabled: Boolean(invitationToken),
  });
  const googleMutation = useMutation({
    mutationFn: (input: Parameters<typeof authClient.signIn.social>[0]) =>
      authClient.signIn.social(input),
  });
  const signUpMutation = useMutation({
    mutationFn: ({
      input,
      options,
    }: {
      input: Parameters<typeof authClient.signUp.email>[0];
      options: Parameters<typeof authClient.signUp.email>[1];
    }) => authClient.signUp.email(input, options),
  });
  const signInMutation = useMutation({
    mutationFn: (input: Parameters<typeof authClientWithoutRedirect.signIn.email>[0]) =>
      authClientWithoutRedirect.signIn.email(input),
  });

  const invitation = invitationToken
    ? invitationQuery.isError
      ? { valid: false }
      : (invitationQuery.data ?? null)
    : { valid: false };

  return {
    invitation,
    invitationEmail: invitationQuery.data?.email,
    startGoogle: googleMutation.mutateAsync,
    signUp: signUpMutation.mutateAsync,
    signIn: signInMutation.mutateAsync,
    async completeRegistration(authenticated: boolean) {
      if (authenticated) await refreshAccessSession(queryClient);
      await resetAdminWaitlist(queryClient);
    },
  };
}
