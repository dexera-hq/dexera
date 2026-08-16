import type { Locale } from "@dexera/localization";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Languages,
  LogOut,
  Settings,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import type { AccessUser } from "@/lib/access-context";
import { getLocale, m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type AccountMenuContentProps = {
  busy: boolean;
  onSelectLocale: (locale: Locale) => void;
  onSignOut: () => void;
  setView: (view: "account" | "language") => void;
  user: AccessUser;
  view: "account" | "language";
};

export function AccountMenuContent({
  busy,
  onSelectLocale,
  onSignOut,
  setView,
  user,
  view,
}: AccountMenuContentProps) {
  if (view === "language") {
    return (
      <>
        <button
          type="button"
          role="menuitem"
          onClick={() => setView("account")}
          className="flex h-10 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[12px] font-semibold hover:bg-[#f4f6f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff]"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          {m.sidebar_language()}
        </button>
        <div aria-hidden="true" className="mb-1 border-b border-[#e5e7eb]" />
        {(["en", "fr"] as Locale[]).map((locale) => {
          const selected = getLocale() === locale;
          return (
            <button
              key={locale}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              disabled={busy}
              onClick={() => onSelectLocale(locale)}
              className="flex h-[42px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[12px] font-medium hover:bg-[#f4f6f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff] disabled:opacity-50"
            >
              <span className="flex size-4 items-center justify-center">
                {selected ? <Check aria-hidden="true" className="size-3.5 text-[#0b6dff]" /> : null}
              </span>
              {locale === "en" ? m.sidebar_language_english() : m.sidebar_language_french()}
            </button>
          );
        })}
      </>
    );
  }

  return (
    <>
      <div className="flex h-16 items-center gap-2.5 px-2">
        <div className="flex size-[38px] shrink-0 items-center justify-center rounded-[10px] border border-[#d5d9df] bg-[#f3f4f6]">
          <UserRound aria-hidden="true" className="size-[21px] text-[#a6a9ae]" strokeWidth={2} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-[#111827]">{user.name}</p>
          <p className="truncate text-[11px] font-medium text-[#6b7280]">{user.email}</p>
        </div>
      </div>
      <div className="flex h-[34px] items-center justify-between rounded-lg bg-[#f4f6f8] px-2.5">
        <span className="text-[11px] font-semibold text-[#374151]">{m.sidebar_free_plan()}</span>
        <button
          type="button"
          aria-disabled="true"
          onClick={() => undefined}
          className="text-[11px] font-bold text-[#0b6dff]"
        >
          {m.sidebar_upgrade()}
        </button>
      </div>
      <div aria-hidden="true" className="h-2 border-b border-[#e5e7eb]" />
      <MenuButton icon={UserRound} label={m.sidebar_profile()} disabled />
      <MenuButton icon={Settings} label={m.sidebar_settings()} disabled />
      <MenuButton
        icon={Languages}
        label={m.sidebar_language()}
        suffix={<ChevronRight aria-hidden="true" className="size-4 text-[#6b7280]" />}
        onClick={() => setView("language")}
      />
      <MenuButton
        icon={LogOut}
        label={m.sidebar_log_out()}
        destructive
        disabled={busy}
        onClick={onSignOut}
      />
    </>
  );
}

function MenuButton({
  destructive = false,
  disabled = false,
  icon: Icon,
  label,
  onClick,
  suffix,
}: {
  destructive?: boolean;
  disabled?: boolean;
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  suffix?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-disabled={disabled || undefined}
      onClick={disabled ? () => undefined : onClick}
      className={cn(
        "flex h-[38px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[12px] font-medium hover:bg-[#f4f6f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff]",
        destructive ? "text-[#dc2626]" : "text-[#1f2937]",
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={2} />
      <span className="flex-1">{label}</span>
      {suffix}
    </button>
  );
}
