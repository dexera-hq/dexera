import { Search, Send } from "lucide-react";
import type { FormEvent } from "react";

import { FormField } from "@/components/form-field";
import { StatefulButton } from "@/components/stateful-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { m } from "@/lib/i18n";

import {
  type InviteFormState,
  type Role,
  type Status,
  type StatusFilter,
  statuses,
} from "./admin-types";

export function AdminHeader() {
  return (
    <header className="border-b border-[#d8d8d2] pb-6">
      <h1 className="font-display text-4xl font-semibold tracking-[-0.04em]">{m.admin_title()}</h1>
    </header>
  );
}

export function AdminSummary({
  counts,
  setStatus,
}: {
  counts: Partial<Record<Status, number>>;
  setStatus: (status: StatusFilter) => void;
}) {
  return (
    <section className="mt-8 grid gap-3 sm:grid-cols-4">
      {statuses.slice(1).map((item) => (
        <Button
          key={item.value}
          type="button"
          variant="outline"
          onClick={() => setStatus(item.value)}
          className="h-auto flex-col items-start justify-start p-5 text-left"
        >
          <span className="font-mono text-[9px] tracking-[0.12em] text-[#6d6d67]">
            {item.label().toUpperCase()}
          </span>
          <strong className="mt-2 block font-display text-3xl">
            {counts[item.value as Status] ?? 0}
          </strong>
        </Button>
      ))}
    </section>
  );
}

export function AdminToolbar({
  invite,
  setEmail,
  setRole,
  sendInvite,
  search,
  setSearch,
}: {
  invite: InviteFormState;
  setEmail: (email: string) => void;
  setRole: (role: Role) => void;
  sendInvite: (event: FormEvent) => Promise<void>;
  search: string;
  setSearch: (search: string) => void;
}) {
  return (
    <section className="mt-8 rounded-lg border bg-card p-5 text-card-foreground">
      <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <form
          onSubmit={sendInvite}
          className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end"
          noValidate
        >
          <FormField
            id="admin-invite-email"
            label={m.admin_invite_label()}
            error={invite.error}
            className="min-w-0 flex-1"
          >
            <Input
              id="admin-invite-email"
              type="email"
              placeholder={m.admin_invite_placeholder()}
              value={invite.email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={Boolean(invite.error) || undefined}
              aria-describedby={invite.error ? "admin-invite-email-error" : undefined}
            />
          </FormField>
          <ToggleGroup
            type="single"
            variant="outline"
            value={invite.role}
            onValueChange={(role) => {
              if (role === "member" || role === "tester") setRole(role);
            }}
            aria-label={m.common_access()}
          >
            {(["member", "tester"] as Role[]).map((role) => (
              <ToggleGroupItem key={role} value={role} className="capitalize">
                {role}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <StatefulButton
            type="submit"
            state={invite.state}
            loadingText={m.common_sending()}
            successText={m.common_sent()}
            errorText={m.common_retry()}
            icon={<Send className="size-4" />}
            size="lg"
          >
            {m.admin_send_invite()}
          </StatefulButton>
        </form>
        <InputGroup className="w-full lg:max-w-xs">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            aria-label={m.admin_search_label()}
            placeholder={m.admin_search_placeholder()}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </InputGroup>
      </div>
    </section>
  );
}

export function AdminFilters({
  status,
  setStatus,
}: {
  status: StatusFilter;
  setStatus: (status: StatusFilter) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      value={status}
      onValueChange={(value) => {
        if (statuses.some((item) => item.value === value)) setStatus(value as StatusFilter);
      }}
      className="mt-5 flex-wrap"
      aria-label={m.common_status()}
    >
      {statuses.map((item) => (
        <ToggleGroupItem
          key={item.value}
          value={item.value}
          className="font-mono text-[10px] tracking-[0.08em]"
        >
          {item.label().toUpperCase()}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
