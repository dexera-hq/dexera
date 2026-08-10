"use client";

import Image from "next/image";
import {
  BarChart3,
  Bell,
  Bookmark,
  ChevronRight,
  CircleHelp,
  LayoutDashboard,
  PanelLeft,
  Settings2,
  Sparkles,
} from "lucide-react";

import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2.5", !compact && "h-13 border-b px-3")}>
      <Image
        src="/brand/dexera-logo.png"
        alt=""
        width={32}
        height={32}
        className="size-8 rounded-md"
        priority
      />
      <div>
        <p className="text-sm font-bold tracking-[-0.02em]">DEXERA</p>
        {!compact ? (
          <p className="text-[0.625rem] text-muted-foreground">MARKET INTELLIGENCE</p>
        ) : null}
      </div>
    </div>
  );
}

function Navigation() {
  const items = [
    { label: "Today", icon: LayoutDashboard, disabled: true },
    { label: "FX Explorer", icon: BarChart3, active: true },
    { label: "Saved research", icon: Bookmark, disabled: true },
  ];

  return (
    <nav aria-label="Primary" className="space-y-5 p-3">
      <div>
        <p className="px-2 text-[0.625rem] font-semibold tracking-widest text-muted-foreground uppercase">
          Workspace
        </p>
        <div className="mt-2 space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                disabled={item.disabled}
                aria-current={item.active ? "page" : undefined}
                className={cn(
                  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium transition-colors",
                  item.active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  item.disabled && "cursor-not-allowed opacity-45",
                )}
              >
                <Icon aria-hidden="true" className="size-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <p className="px-2 text-[0.625rem] font-semibold tracking-widest text-muted-foreground uppercase">
          System
        </p>
        <div className="mt-2 space-y-1">
          <button
            type="button"
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Settings2 aria-hidden="true" className="size-3.5" />
            Settings
          </button>
          <button
            type="button"
            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <CircleHelp aria-hidden="true" className="size-3.5" />
            UI guide
          </button>
        </div>
      </div>
    </nav>
  );
}

function DesktopSidebar() {
  return (
    <aside className="hidden min-h-dvh border-r bg-sidebar lg:flex lg:flex-col">
      <Brand />
      <Navigation />
      <div className="mt-auto border-t p-3">
        <div className="rounded-lg border bg-card p-3">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <Sparkles aria-hidden="true" className="size-3.5 text-positive-foreground" />
            UI system preview
          </div>
          <p className="mt-1.5 text-[0.6875rem] leading-4 text-muted-foreground">
            Deterministic fixtures · no live market connection.
          </p>
        </div>
      </div>
    </aside>
  );
}

function DashboardHeader({ onOpenNavigation }: { onOpenNavigation: () => void }) {
  return (
    <header className="sticky top-0 z-30 flex h-13 items-center justify-between border-b bg-card/95 px-3 backdrop-blur lg:px-5">
      <div className="flex items-center gap-2 lg:hidden">
        <Button variant="ghost" size="icon" aria-label="Open navigation" onClick={onOpenNavigation}>
          <PanelLeft />
        </Button>
        <Brand compact />
      </div>
      <div className="hidden items-center gap-2 text-xs text-muted-foreground lg:flex">
        <span>Markets</span>
        <ChevronRight aria-hidden="true" className="size-3" />
        <span className="font-medium text-foreground">FX Explorer</span>
      </div>
      <div className="flex items-center gap-1.5">
        <StatusBadge status="fixture" />
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" size="icon" aria-label="Notifications" />}
          >
            <Bell />
          </TooltipTrigger>
          <TooltipContent>Notifications are unavailable in this preview</TooltipContent>
        </Tooltip>
      </div>
    </header>
  );
}

interface MobileNavigationProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function MobileNavigation({ open, onOpenChange }: MobileNavigationProps) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange} swipeDirection="left">
      <DrawerContent className="w-64">
        <DrawerHeader className="border-b pb-3">
          <DrawerTitle>Dexera navigation</DrawerTitle>
          <DrawerDescription>Research workspace sections</DrawerDescription>
        </DrawerHeader>
        <Brand />
        <Navigation />
        <DrawerFooter>
          <DrawerClose render={<Button variant="outline" />}>Close navigation</DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

export { DashboardHeader, DesktopSidebar, MobileNavigation };
