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
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { LocaleSelector } from "@/components/patterns/locale-selector";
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
import { localeRegistry, type Locale } from "@/i18n/config";
import { Link } from "@/i18n/navigation";

function Brand({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("ui");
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
          <p className="text-[0.625rem] text-muted-foreground">{t("brandTagline")}</p>
        ) : null}
      </div>
    </div>
  );
}

function Navigation() {
  const t = useTranslations("ui.navigation");
  const items = [
    { label: t("today"), icon: LayoutDashboard, disabled: true },
    { label: t("fxExplorer"), icon: BarChart3, active: true },
    { label: t("savedResearch"), icon: Bookmark, disabled: true },
  ];

  return (
    <nav aria-label={t("primary")} className="space-y-5 p-3">
      <div>
        <p className="px-2 text-[0.625rem] font-semibold tracking-widest text-muted-foreground uppercase">
          {t("workspace")}
        </p>
        <div className="mt-2 space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                disabled={item.disabled ?? item.active}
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
          {t("system")}
        </p>
        <div className="mt-2 space-y-1">
          <button
            type="button"
            disabled
            className="flex h-8 w-full cursor-not-allowed items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-muted-foreground opacity-45"
          >
            <Settings2 aria-hidden="true" className="size-3.5" />
            {t("settings")}
          </button>
          <Link
            href="/ui/"
            aria-current="page"
            className="flex h-8 w-full items-center gap-2 rounded-md bg-sidebar-accent px-2 text-left text-xs font-medium text-sidebar-accent-foreground"
          >
            <CircleHelp aria-hidden="true" className="size-3.5" />
            {t("uiGuide")}
          </Link>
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
    </aside>
  );
}

function DashboardHeader({ onOpenNavigation }: { onOpenNavigation: () => void }) {
  const t = useTranslations("ui.navigation");
  const common = useTranslations("common.localeSelector");
  const locale = useLocale();
  const labels = Object.fromEntries(
    localeRegistry.map((entry) => [entry.id, common(entry.id)]),
  ) as Record<Locale, string>;

  return (
    <header className="sticky top-0 z-30 flex h-13 items-center justify-between border-b bg-card/95 px-3 backdrop-blur lg:px-5">
      <div className="flex items-center gap-2 lg:hidden">
        <Button variant="ghost" size="icon" aria-label={t("open")} onClick={onOpenNavigation}>
          <PanelLeft />
        </Button>
        <Brand compact />
      </div>
      <div className="hidden items-center gap-2 text-xs text-muted-foreground lg:flex">
        <span>{t("uiSystem")}</span>
        <ChevronRight aria-hidden="true" className="size-3" />
        <span className="font-medium text-foreground">{t("fxExplorer")}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon" aria-label={t("notificationsUnavailable")} />
            }
          >
            <Bell />
          </TooltipTrigger>
          <TooltipContent>{t("notificationsUnavailable")}</TooltipContent>
        </Tooltip>
        <LocaleSelector locale={locale} label={common("label")} labels={labels} />
      </div>
    </header>
  );
}

interface MobileNavigationProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function MobileNavigation({ open, onOpenChange }: MobileNavigationProps) {
  const t = useTranslations("ui.navigation");
  return (
    <Drawer open={open} onOpenChange={onOpenChange} swipeDirection="left">
      <DrawerContent className="w-64">
        <DrawerHeader className="border-b pb-3">
          <DrawerTitle>{t("drawerTitle")}</DrawerTitle>
          <DrawerDescription>{t("drawerDescription")}</DrawerDescription>
        </DrawerHeader>
        <Brand />
        <Navigation />
        <DrawerFooter>
          <DrawerClose render={<Button variant="outline" />}>{t("close")}</DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

export { DashboardHeader, DesktopSidebar, MobileNavigation };
