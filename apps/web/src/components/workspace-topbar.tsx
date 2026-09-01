import ChevronDownIcon from "@hugeicons/core-free-icons/ChevronDownIcon";
import Notification01Icon from "@hugeicons/core-free-icons/Notification01Icon";
import PanelLeftIcon from "@hugeicons/core-free-icons/PanelLeftIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLocation } from "react-router-dom";

import { AnimatedSidebarTrigger } from "@/components/beui/animated-sidebar";
import { Tooltip } from "@/components/beui/tooltip";
import { useAccess } from "@/lib/access-context";
import { deLocalizeHref, m } from "@/lib/i18n";

function userInitials(name: string, email: string) {
  const emailName = email.split("@", 1)[0] ?? "";
  const source = name.trim() || emailName;
  const parts = source.split(/[\s._-]+/u).filter(Boolean);
  const first = parts[0] ?? "";
  const second = parts.length > 1 ? (parts.at(-1) ?? "") : first.slice(1);

  return `${first[0] ?? ""}${second[0] ?? ""}`.toUpperCase() || "DX";
}

export function WorkspaceTopbar() {
  const { user } = useAccess();
  const location = useLocation();
  const name = user?.name.trim() || user?.email || "Dexera";
  const initials = userInitials(user?.name ?? "", user?.email ?? "");
  const pageTitle =
    deLocalizeHref(location.pathname) === "/app/admin" ? m.admin_title() : m.sidebar_market_pulse();

  return (
    <header
      aria-label={m.topbar_workspace()}
      className="dark relative flex h-(--workspace-topbar-height) shrink-0 items-center bg-card px-4 text-foreground sm:px-6 md:mt-2 md:mr-2 md:rounded-r-xl md:pb-2 lg:px-8"
    >
      <div data-slot="workspace-topbar-controls" className="flex h-10 w-full items-center">
        <AnimatedSidebarTrigger
          aria-label={m.sidebar_mobile_open()}
          className="size-10 border border-border bg-background text-muted-foreground shadow-sm md:hidden"
        >
          <HugeiconsIcon icon={PanelLeftIcon} aria-hidden="true" className="size-5" />
        </AnimatedSidebarTrigger>
        <h1 className="ml-3 truncate text-lg font-semibold tracking-tight text-foreground md:ml-0">
          {pageTitle}
        </h1>
        <div className="ml-auto flex h-10 items-center gap-2">
          <Tooltip content={m.topbar_notifications()} side="bottom">
            <output
              aria-label={m.topbar_notifications()}
              className="relative flex size-10 items-center justify-center rounded-lg"
            >
              <HugeiconsIcon
                icon={Notification01Icon}
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
              <span
                aria-hidden="true"
                className="absolute right-2 top-[7px] size-[7px] rounded-full border-2 border-card bg-[#ef4444]"
              />
            </output>
          </Tooltip>
          <span aria-hidden="true" className="h-5 w-px bg-border" />
          <div
            aria-label={m.topbar_user_profile({ name })}
            className="flex h-10 min-w-0 items-center gap-2 rounded-lg py-1 pl-1 pr-2"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-background text-[11px] font-bold text-foreground">
              {initials}
            </span>
            <span className="hidden max-w-48 truncate text-[13px] font-semibold text-foreground sm:inline">
              {name}
            </span>
            <HugeiconsIcon
              icon={ChevronDownIcon}
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </div>
        </div>
      </div>
      <span
        aria-hidden="true"
        data-slot="workspace-topbar-separator"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border/70 md:-left-2 md:bg-[linear-gradient(to_right,var(--workspace-chrome)_0,var(--border)_2.5rem,var(--border)_100%)]"
      />
    </header>
  );
}
