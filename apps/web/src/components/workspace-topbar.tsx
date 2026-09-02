import PanelLeftCloseIcon from "@hugeicons/core-free-icons/PanelLeftCloseIcon";
import PanelLeftIcon from "@hugeicons/core-free-icons/PanelLeftIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useLocation } from "react-router-dom";

import { AnimatedSidebarTrigger, useAnimatedSidebar } from "@/components/beui/animated-sidebar";
import { deLocalizeHref, m } from "@/lib/i18n";

export function WorkspaceTopbar() {
  const sidebar = useAnimatedSidebar();
  const location = useLocation();
  const pageTitle =
    deLocalizeHref(location.pathname) === "/app/admin" ? m.admin_title() : m.sidebar_market_pulse();
  const triggerLabel = sidebar.isMobile
    ? m.sidebar_mobile_open()
    : sidebar.state === "expanded"
      ? m.sidebar_collapse()
      : m.sidebar_expand();
  const triggerIcon =
    !sidebar.isMobile && sidebar.state === "expanded" ? PanelLeftCloseIcon : PanelLeftIcon;

  return (
    <header
      aria-label={m.topbar_workspace()}
      className="dark relative flex h-(--workspace-topbar-height) shrink-0 items-center bg-card px-4 text-foreground sm:px-6 md:mt-2 md:mr-2 md:rounded-r-xl md:pb-2 lg:px-8"
    >
      <div data-slot="workspace-topbar-controls" className="flex h-10 w-full items-center">
        <AnimatedSidebarTrigger
          aria-label={triggerLabel}
          className="size-10 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <HugeiconsIcon icon={triggerIcon} aria-hidden="true" className="size-5" />
        </AnimatedSidebarTrigger>
        <h1 className="ml-3 truncate text-lg font-semibold tracking-tight text-foreground">
          {pageTitle}
        </h1>
      </div>
      <span
        aria-hidden="true"
        data-slot="workspace-topbar-separator"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border/70 md:-left-2 md:bg-[linear-gradient(to_right,var(--workspace-chrome)_0,var(--border)_2.5rem,var(--border)_100%)]"
      />
    </header>
  );
}
