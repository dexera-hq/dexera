import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import UserAdd01Icon from "@hugeicons/core-free-icons/UserAdd01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ComponentProps } from "react";
import { useState } from "react";

import { Button } from "@/components/beui/button";
import {
  CenterMorphModal,
  CenterMorphModalContent,
  CenterMorphModalTrigger,
} from "@/components/beui/center-morph-modal";
import { Input } from "@/components/beui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/beui/popover";
import { m } from "@/lib/i18n";

import { AdminInvite } from "./admin-invite";

type InviteProps = ComponentProps<typeof AdminInvite> & { reset: () => void };

export function AdminToolbar({
  search,
  setSearch,
  exporting,
  exportCsv,
  invitation,
}: {
  search: string;
  setSearch: (search: string) => void;
  exporting: boolean;
  exportCsv: () => Promise<void>;
  invitation: InviteProps;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  function updateInviteOpen(open: boolean) {
    setInviteOpen(open);
    if (!open) invitation.reset();
  }

  return (
    <header className="flex flex-col gap-4 border-b border-[var(--waitlist-border)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between lg:px-6">
      <div>
        <h2 className="text-base font-semibold text-[var(--waitlist-strong)]">
          {m.admin_waitlist_section()}
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{m.admin_waitlist_description()}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Popover open={searchOpen} onOpenChange={setSearchOpen} side="bottom" align="end">
          <PopoverTrigger>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={Boolean(search)}
              className={search ? "border-primary/40 bg-primary/5" : undefined}
            >
              <HugeiconsIcon icon={Search01Icon} className="size-4" />
              {m.common_search()}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[min(22rem,calc(100vw-2rem))] border border-[var(--waitlist-invited)] p-3">
            <div className="space-y-2">
              <label
                htmlFor="admin-waitlist-search"
                className="text-xs font-medium text-foreground"
              >
                {m.admin_search_label()}
              </label>
              <Input
                id="admin-waitlist-search"
                aria-label={m.admin_search_label()}
                placeholder={m.admin_search_placeholder()}
                value={search}
                onChange={setSearch}
                leftIcon={<HugeiconsIcon icon={Search01Icon} />}
                rightIcon={
                  search ? (
                    <button
                      type="button"
                      aria-label={m.admin_clear_search()}
                      onClick={() => setSearch("")}
                      className="rounded-sm text-muted-foreground hover:text-foreground"
                    >
                      <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
                    </button>
                  ) : undefined
                }
              />
            </div>
          </PopoverContent>
        </Popover>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={exporting}
          aria-busy={exporting}
          onClick={() => void exportCsv()}
        >
          <HugeiconsIcon icon={Download01Icon} className="size-4" />
          {exporting ? m.admin_exporting() : m.admin_export_csv()}
        </Button>

        <CenterMorphModal open={inviteOpen} onOpenChange={updateInviteOpen}>
          <CenterMorphModalTrigger>
            <Button type="button" size="sm">
              <HugeiconsIcon icon={UserAdd01Icon} className="size-4" />
              {m.admin_invite_member()}
            </Button>
          </CenterMorphModalTrigger>
          <CenterMorphModalContent
            ariaLabel={m.admin_invite_label()}
            closeButtonLabel={m.admin_cancel()}
            className="max-w-md rounded-xl"
          >
            <AdminInvite
              email={invitation.email}
              error={invitation.error}
              state={invitation.state}
              setEmail={invitation.setEmail}
              sendInvite={invitation.sendInvite}
              onSent={() => updateInviteOpen(false)}
            />
          </CenterMorphModalContent>
        </CenterMorphModal>
      </div>
    </header>
  );
}
