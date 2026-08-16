import { ArrowLeft, LogOut, Search, Send } from "lucide-react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";

import { Button, StatefulButton } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { m } from "@/lib/i18n";

import {
  type InviteFormState,
  type Role,
  type Status,
  type StatusFilter,
  statuses,
} from "./admin-types";

export function AdminHeader({ signOut }: { signOut: () => Promise<void> }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#d8d8d2] pb-6">
      <div>
        <Link
          to="/app"
          className="inline-flex items-center gap-2 font-mono text-[10px] tracking-[0.1em] text-[#6d6d67]"
        >
          <ArrowLeft className="size-3.5" /> {m.admin_workspace()}
        </Link>
        <h1 className="mt-3 font-display text-4xl font-semibold tracking-[-0.04em]">
          {m.admin_title()}
        </h1>
      </div>
      <div className="flex items-start gap-3">
        <Button variant="ghost" onClick={signOut} className="rounded-none">
          <LogOut className="size-4" /> {m.common_sign_out()}
        </Button>
      </div>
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
    <section className="mt-8 grid gap-px bg-[#d8d8d2] sm:grid-cols-4">
      {statuses.slice(1).map((item) => (
        <Button
          key={item.value}
          variant="ghost"
          onClick={() => setStatus(item.value)}
          className="h-auto flex-col items-start justify-start rounded-none bg-[#f5f5f2] p-5 text-left hover:bg-white"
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
    <section className="mt-8 border border-[#d8d8d2] bg-white p-5">
      <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <form
          onSubmit={sendInvite}
          className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-end"
          noValidate
        >
          <Input
            label={m.admin_invite_label()}
            type="email"
            placeholder={m.admin_invite_placeholder()}
            value={invite.email}
            onChange={setEmail}
            error={invite.error}
            className="min-w-0 flex-1"
            classNames={{ field: "rounded-none bg-[#f5f5f2]", label: "font-mono text-[10px]" }}
          />
          <div className="flex h-11 border border-[#d8d8d2]">
            {(["member", "tester"] as Role[]).map((role) => (
              <Button
                key={role}
                variant="ghost"
                onClick={() => setRole(role)}
                aria-pressed={invite.role === role}
                className={`h-full rounded-none px-4 text-[12px] capitalize ${invite.role === role ? "bg-[#050505] text-white hover:bg-[#050505] hover:text-white" : "bg-white text-[#050505]"}`}
              >
                {role}
              </Button>
            ))}
          </div>
          <StatefulButton
            type="submit"
            state={invite.state}
            loadingText={m.common_sending()}
            successText={m.common_sent()}
            errorText={m.common_retry()}
            icon={<Send className="size-4" />}
            className="h-11 rounded-none"
          >
            {m.admin_send_invite()}
          </StatefulButton>
        </form>
        <Input
          aria-label={m.admin_search_label()}
          placeholder={m.admin_search_placeholder()}
          value={search}
          onChange={setSearch}
          leftIcon={<Search />}
          className="w-full lg:max-w-xs"
          classNames={{ field: "rounded-none bg-[#f5f5f2]" }}
        />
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
    <div className="mt-5 flex flex-wrap gap-2">
      {statuses.map((item) => (
        <Button
          key={item.value}
          variant="ghost"
          onClick={() => setStatus(item.value)}
          aria-pressed={status === item.value}
          className={`h-auto rounded-none border px-4 py-2 font-mono text-[10px] tracking-[0.08em] ${status === item.value ? "border-[#050505] bg-[#050505] text-white hover:bg-[#050505] hover:text-white" : "border-[#d8d8d2] text-[#050505]"}`}
        >
          {item.label().toUpperCase()}
        </Button>
      ))}
    </div>
  );
}
