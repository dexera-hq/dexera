import { CircleHelp, LogOut, Settings, ShieldCheck, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useAccess } from "@/lib/access-context";
import { authClient } from "@/lib/auth-client";
import { m } from "@/lib/i18n";

import { AnimatedLabel } from "./sidebar-motion";

const utilityButtonClass =
  "h-7 rounded-md px-2 text-[13px] font-normal text-[#606977] hover:bg-white hover:text-[#252c39] group-data-[collapsible=icon]:h-9! group-data-[collapsible=icon]:w-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:p-0!";

function UtilityButton({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        tooltip={label}
        aria-label={label}
        className={utilityButtonClass}
      >
        <Icon
          aria-hidden="true"
          className="size-4 text-[#737c89] group-data-[collapsible=icon]:size-[18px]"
          strokeWidth={1.8}
        />
        <AnimatedLabel>{label}</AnimatedLabel>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function SidebarUtilities() {
  const { user, refresh } = useAccess();
  const location = useLocation();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const result = await authClient.signOut();
      if (!result.error) await refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <SidebarMenu className="gap-0.5">
      {user?.role === "admin" ? (
        <SidebarMenuItem>
          <SidebarMenuButton
            asChild
            isActive={location.pathname === "/app/admin"}
            tooltip={m.sidebar_access_admin()}
            aria-label={m.sidebar_access_admin()}
            className={`${utilityButtonClass} data-[active=true]:bg-white data-[active=true]:font-medium data-[active=true]:text-[#252c39]`}
          >
            <Link
              to="/app/admin"
              aria-current={location.pathname === "/app/admin" ? "page" : undefined}
            >
              <ShieldCheck
                aria-hidden="true"
                className="size-4 text-[#737c89] group-data-[collapsible=icon]:size-[18px]"
              />
              <AnimatedLabel>{m.sidebar_access_admin()}</AnimatedLabel>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      <UtilityButton icon={CircleHelp} label={m.sidebar_help_center()} />
      <UtilityButton icon={Settings} label={m.sidebar_settings()} />
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          tooltip={m.common_sign_out()}
          aria-label={m.common_sign_out()}
          disabled={signingOut}
          aria-busy={signingOut || undefined}
          onClick={() => void signOut()}
          className={utilityButtonClass}
        >
          <LogOut
            aria-hidden="true"
            className="size-4 text-[#737c89] group-data-[collapsible=icon]:size-[18px]"
            strokeWidth={1.8}
          />
          <AnimatedLabel>{m.common_sign_out()}</AnimatedLabel>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
