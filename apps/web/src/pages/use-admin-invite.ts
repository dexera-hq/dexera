import type { FormEvent } from "react";
import { useState } from "react";
import { toast } from "sonner";

import type { ButtonState } from "@/components/stateful-button";
import { apiFetch } from "@/lib/api";
import { humanizeError } from "@/lib/errors";
import { isValidEmail } from "@/lib/forms";
import { getLocale, m } from "@/lib/i18n";

export function useAdminInvite(onSuccess?: () => void | Promise<void>) {
  const [email, setEmailState] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [error, setError] = useState("");

  function setEmail(nextEmail: string) {
    setEmailState(nextEmail);
    setError("");
    if (state === "error") setState("idle");
  }

  async function sendInvite(event: FormEvent) {
    event.preventDefault();
    if (!isValidEmail(email)) {
      setError(m.error_invalid_email());
      setState("error");
      return;
    }

    setState("loading");
    setError("");
    try {
      await apiFetch("/admin/invitations", {
        method: "POST",
        body: JSON.stringify({ email, locale: getLocale() }),
      });
      setState("success");
      setEmailState("");
      toast.success(m.admin_invitation_sent());
      await onSuccess?.();
    } catch (requestError) {
      const description = humanizeError(requestError);
      setState("error");
      setError(description);
      toast.error(m.admin_invitation_failed(), { description });
    }
  }

  return { email, error, state, setEmail, sendInvite };
}
