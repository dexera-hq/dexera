import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleHelp, LogOut, Settings, ShieldCheck, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useAccess } from "@/lib/access-context";
import { useAuthenticationServices } from "@/lib/authentication-service";
import { m } from "@/lib/i18n";
import { clearPrivateQueries } from "@/lib/query-client";

import { AnimatedLabel } from "./sidebar-motion";

const utilityButtonClass =
  "rounded-md text-[13px] font-normal text-[#606977] hover:bg-white hover:text-[#252c39]";

function UtilityButton({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        tooltip={{ children: label }}
        aria-label={label}
        className={utilityButtonClass}
      >
        <Icon aria-hidden="true" className="size-4! text-[#737c89]" strokeWidth={1.8} />
        <AnimatedLabel>{label}</AnimatedLabel>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function SidebarUtilities() {
  const authentication = useAuthenticationServices();
  const queryClient = useQueryClient();
  const { user } = useAccess();
  const { setOpenMobile } = useSidebar();
  const location = useLocation();
  const [signingOut, setSigningOut] = useState(false);
  const signOutMutation = useMutation({ mutationFn: () => authentication.signOut() });

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const result = await signOutMutation.mutateAsync();
      if (!result.error) await clearPrivateQueries(queryClient);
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
            tooltip={{ children: m.sidebar_access_admin() }}
            aria-label={m.sidebar_access_admin()}
            className={`${utilityButtonClass} data-[active=true]:bg-white data-[active=true]:font-medium data-[active=true]:text-[#252c39]`}
          >
            <Link
              to="/app/admin"
              onClick={() => setOpenMobile(false)}
              aria-current={location.pathname === "/app/admin" ? "page" : undefined}
            >
              <ShieldCheck aria-hidden="true" className="size-4! text-[#737c89]" />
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
          tooltip={{ children: m.common_sign_out() }}
          aria-label={m.common_sign_out()}
          disabled={signingOut}
          aria-busy={signingOut || undefined}
          onClick={() => void signOut()}
          className={utilityButtonClass}
        >
          <LogOut aria-hidden="true" className="size-4! text-[#737c89]" strokeWidth={1.8} />
          <AnimatedLabel>{m.common_sign_out()}</AnimatedLabel>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
