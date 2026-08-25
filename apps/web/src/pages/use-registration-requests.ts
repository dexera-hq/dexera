import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useApplicationApi } from "@/lib/application-api-service";
import { useAuthenticationServices } from "@/lib/authentication-service";
import { refreshAccessSession, resetAdminWaitlist } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";

export function useRegistrationRequests(invitationToken: string) {
  const api = useApplicationApi();
  const authentication = useAuthenticationServices();
  const queryClient = useQueryClient();
  const invitationQuery = useQuery({
    queryKey: queryKeys.invitations.inspect(invitationToken),
    queryFn: ({ signal }) => api.inspectInvitation(invitationToken, signal),
    enabled: Boolean(invitationToken),
  });
  const googleMutation = useMutation({
    mutationFn: (input: Parameters<typeof authentication.signInSocial>[0]) =>
      authentication.signInSocial(input),
  });
  const signUpMutation = useMutation({
    mutationFn: ({
      input,
      options,
    }: {
      input: Parameters<typeof authentication.signUpEmail>[0];
      options: Parameters<typeof authentication.signUpEmail>[1];
    }) => authentication.signUpEmail(input, options),
  });
  const signInMutation = useMutation({
    mutationFn: (input: Parameters<typeof authentication.signInEmail>[0]) =>
      authentication.signInEmail(input),
  });

  const invitation = invitationToken
    ? invitationQuery.isError
      ? { valid: false }
      : (invitationQuery.data ?? null)
    : { valid: false };

  return {
    invitation,
    invitationEmail: invitationQuery.data?.valid ? invitationQuery.data.email : undefined,
    startGoogle: googleMutation.mutateAsync,
    signUp: signUpMutation.mutateAsync,
    signIn: signInMutation.mutateAsync,
    async completeRegistration(authenticated: boolean) {
      if (authenticated) await refreshAccessSession(queryClient, api);
      await resetAdminWaitlist(queryClient);
    },
  };
}
