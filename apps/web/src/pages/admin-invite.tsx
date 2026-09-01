import SendIcon from "@hugeicons/core-free-icons/SendIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import type { FormEvent } from "react";

import type { ButtonState } from "@/components/beui/button";
import { StatefulButton } from "@/components/beui/button";
import { Input } from "@/components/beui/input";
import { m } from "@/lib/i18n";

export function AdminInvite({
  email,
  error,
  state,
  setEmail,
  sendInvite,
  onSent,
}: {
  email: string;
  error: string;
  state: ButtonState;
  setEmail: (email: string) => void;
  sendInvite: (event: FormEvent) => Promise<boolean>;
  onSent?: () => void;
}) {
  return (
    <div className="p-6 sm:p-7">
      <div className="mb-6 pr-10">
        <h2 className="text-xl font-semibold tracking-tight">{m.admin_invite_label()}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {m.admin_invite_description()}
        </p>
      </div>
      <form
        onSubmit={(event) => {
          void sendInvite(event).then((sent) => {
            if (sent) onSent?.();
          });
        }}
        className="space-y-4"
        noValidate
      >
        <label htmlFor="admin-invite-email" className="block text-sm font-medium text-foreground">
          {m.common_email()}
        </label>
        <div className="min-w-0">
          <Input
            id="admin-invite-email"
            type="email"
            placeholder={m.admin_invite_placeholder()}
            value={email}
            onChange={setEmail}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? "admin-invite-email-error" : undefined}
            className="h-10 rounded-md border-[var(--waitlist-input-border)] bg-background text-sm shadow-none placeholder:text-[var(--waitlist-subtle)]"
          />
          {error ? (
            <p id="admin-invite-email-error" role="alert" className="mt-1 text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex justify-end pt-1">
          <StatefulButton
            type="submit"
            state={state}
            loadingText={m.common_sending()}
            successText={m.common_sent()}
            errorText={m.common_retry()}
            icon={<HugeiconsIcon icon={SendIcon} className="size-4" />}
            className="h-10 rounded-md px-4"
          >
            {m.admin_send_invite()}
          </StatefulButton>
        </div>
      </form>
    </div>
  );
}
