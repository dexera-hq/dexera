"use client";

import * as React from "react";
import Image from "next/image";
import { BookOpen, LayoutDashboard, PanelLeft } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { localeRegistry, type Locale } from "@/i18n/config";
import { Link } from "@/i18n/navigation";

function Brand({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("dashboard");
  return (
    <Link
      href="/dashboard/"
      aria-label="Dexera"
      className={cn(
        "flex items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
        !compact && "h-13 border-b px-3",
      )}
    >
      <Image
        src="/brand/dexera-logo.png"
        alt=""
        width={32}
        height={32}
        className="size-8 rounded-md"
        priority
      />
      <div className={cn(compact && "hidden sm:block")}>
        <p className="text-sm font-bold tracking-[-0.02em]">DEXERA</p>
        {!compact ? (
          <p className="text-[0.625rem] text-muted-foreground">{t("brandTagline")}</p>
        ) : null}
      </div>
    </Link>
  );
}

function DashboardNavigation() {
  const t = useTranslations("dashboard.navigation");
  return (
    <nav aria-label={t("primary")} className="p-3">
      <Link
        href="/dashboard/"
        aria-current="page"
        className="flex h-9 w-full items-center gap-2 rounded-md bg-sidebar-accent px-2 text-xs font-medium text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/30"
      >
        <LayoutDashboard aria-hidden="true" className="size-3.5" />
        {t("catalog")}
      </Link>
      <Link
        href="/ui/"
        className="mt-1 flex h-9 w-full items-center gap-2 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring/30"
      >
        <BookOpen aria-hidden="true" className="size-3.5" />
        {t("uiSystem")}
      </Link>
    </nav>
  );
}

function MobileDashboardNavigation({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("dashboard.navigation");
  return (
    <Drawer open={open} onOpenChange={onOpenChange} swipeDirection="left">
      <DrawerContent className="w-64">
        <DrawerHeader className="border-b pb-3">
          <DrawerTitle>{t("drawerTitle")}</DrawerTitle>
          <DrawerDescription>{t("drawerDescription")}</DrawerDescription>
        </DrawerHeader>
        <Brand />
        <DashboardNavigation />
        <DrawerFooter>
          <DrawerClose render={<Button variant="outline" />}>{t("close")}</DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations("dashboard.navigation");
  const common = useTranslations("common.localeSelector");
  const locale = useLocale();
  const [mobileNavigationOpen, setMobileNavigationOpen] = React.useState(false);
  const labels = Object.fromEntries(
    localeRegistry.map((entry) => [entry.id, common(entry.id)]),
  ) as Record<Locale, string>;

  return (
    <div className="min-h-dvh bg-background lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)]">
      <aside className="hidden min-h-dvh border-r bg-sidebar lg:flex lg:flex-col">
        <Brand />
        <DashboardNavigation />
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex min-h-13 items-center justify-between gap-3 border-b bg-card/95 px-3 py-2 backdrop-blur lg:px-5">
          <div className="flex min-w-0 items-center gap-2 lg:hidden">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("open")}
              onClick={() => {
                setMobileNavigationOpen(true);
              }}
            >
              <PanelLeft />
            </Button>
            <Brand compact />
          </div>
          <div className="hidden text-xs text-muted-foreground lg:block">
            <span>{t("dashboard")}</span>
            <span aria-hidden="true" className="px-2">
              /
            </span>
            <span className="font-medium text-foreground">{t("catalog")}</span>
          </div>
          <LocaleSelector locale={locale} label={common("label")} labels={labels} />
        </header>
        <main className="mx-auto w-full max-w-[96rem] p-3 md:p-5">{children}</main>
      </div>

      <MobileDashboardNavigation
        open={mobileNavigationOpen}
        onOpenChange={setMobileNavigationOpen}
      />
    </div>
  );
}
