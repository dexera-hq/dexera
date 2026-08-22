import { MailPlus, Send } from "lucide-react";
import type { FormEvent } from "react";

import type { ButtonState } from "@/components/stateful-button";
import { StatefulButton } from "@/components/stateful-button";
import { Input } from "@/components/ui/input";
import { m } from "@/lib/i18n";

export function AdminInvite({
  email,
  error,
  state,
  setEmail,
  sendInvite,
}: {
  email: string;
  error: string;
  state: ButtonState;
  setEmail: (email: string) => void;
  sendInvite: (event: FormEvent) => Promise<void>;
}) {
  return (
    <section className="rounded-[10px] border border-[var(--waitlist-border)] bg-[var(--waitlist-panel)] px-5 py-2">
      <form
        onSubmit={sendInvite}
        className="flex min-h-[38px] flex-col gap-3 md:flex-row md:items-center"
        noValidate
      >
        <label
          htmlFor="admin-invite-email"
          className="inline-flex w-full shrink-0 items-center gap-2 text-sm font-medium text-[var(--waitlist-prompt)] md:w-[174px]"
        >
          <MailPlus className="size-[17px] text-[var(--waitlist-total)]" />
          {m.admin_invite_label()}
        </label>
        <div className="min-w-0 flex-1">
          <Input
            id="admin-invite-email"
            type="email"
            placeholder={m.admin_invite_placeholder()}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error ? "admin-invite-email-error" : undefined}
            className="h-[38px] rounded-[6px] border-[var(--waitlist-input-border)] bg-background text-sm shadow-none placeholder:text-[var(--waitlist-subtle)]"
          />
          {error ? (
            <p id="admin-invite-email-error" role="alert" className="mt-1 text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <StatefulButton
          type="submit"
          state={state}
          loadingText={m.common_sending()}
          successText={m.common_sent()}
          errorText={m.common_retry()}
          icon={<Send className="size-4" />}
          className="h-[38px] rounded-[6px] px-3.5"
        >
          {m.admin_send_invite()}
        </StatefulButton>
      </form>
    </section>
  );
}
