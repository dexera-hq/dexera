import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { FormEvent } from "react";
import { useState } from "react";

import type { ButtonState } from "@/components/beui/button";
import { useToast } from "@/components/toast-provider";
import { isCommittedEmailError } from "@/lib/api";
import { useApplicationApi } from "@/lib/application-api-service";
import { validateEmail } from "@/lib/contract-validation";
import { humanizeError } from "@/lib/errors";
import { getLocale, m } from "@/lib/i18n";
import { resetAdminWaitlist } from "@/lib/query-client";

export function useAdminInvite() {
  const api = useApplicationApi();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [email, setEmailState] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [error, setError] = useState("");
  const invitationMutation = useMutation({
    mutationFn: (input: { email: string; locale: ReturnType<typeof getLocale> }) =>
      api.createInvitation(input),
  });

  function setEmail(nextEmail: string) {
    setEmailState(nextEmail);
    setError("");
    if (state === "error") setState("idle");
  }

  async function sendInvite(event: FormEvent) {
    event.preventDefault();
    const validationError = validateEmail(email);
    if (validationError) {
      setError(validationError);
      setState("error");
      return false;
    }

    setState("loading");
    setError("");
    try {
      await invitationMutation.mutateAsync({ email, locale: getLocale() });
      setState("success");
      setEmailState("");
      toast.success(m.admin_invitation_sent());
      await resetAdminWaitlist(queryClient);
      return true;
    } catch (requestError) {
      if (isCommittedEmailError(requestError)) {
        setState("idle");
        setEmailState("");
        toast.warning(m.admin_email_delayed());
        await resetAdminWaitlist(queryClient);
        return true;
      }
      const description = humanizeError(requestError);
      setState("error");
      setError(description);
      toast.error(m.admin_invitation_failed(), { description });
      return false;
    }
  }

  function reset() {
    setEmailState("");
    setError("");
    setState("idle");
  }

  return { email, error, state, setEmail, sendInvite, reset };
}
