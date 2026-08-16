import type { Locale } from "@dexera/localization";
import { ChevronDown, UserRound } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { type AccessUser, useAccess } from "@/lib/access-context";
import { authClient } from "@/lib/auth-client";
import { getLocale, localizeUrl, m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { AccountMenuContent } from "./account-menu-content";
import { CollapsedTooltip } from "./sidebar-controls";

export function AccountMenu({ collapsed, user }: { collapsed: boolean; user: AccessUser }) {
  const navigate = useNavigate();
  const { refresh } = useAccess();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"account" | "language">("account");
  const [busy, setBusy] = useState(false);

  function closeMenu(returnFocus = false) {
    setOpen(false);
    setView("account");
    if (returnFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  useEffect(() => {
    if (!open) return;
    const focusFrame = window.requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLElement>(
          '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]:not(:disabled)',
        )
        ?.focus();
    });
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) closeMenu();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeMenu(true);
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, view]);

  function handleMenuKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]:not(:disabled)',
      ),
    );
    if (items.length === 0) return;
    if (event.key === "Home") return items[0]?.focus();
    if (event.key === "End") return items.at(-1)?.focus();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const direction = event.key === "ArrowDown" ? 1 : -1;
    items[(current + direction + items.length) % items.length]?.focus();
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    await authClient.signOut();
    await refresh();
    navigate("/", { replace: true });
  }

  async function selectLocale(locale: Locale) {
    if (busy) return;
    if (locale === getLocale()) return closeMenu(true);
    setBusy(true);
    try {
      const result = await authClient.updateUser({ locale });
      if (result.error) return;
      await refresh().catch(() => undefined);
      window.location.assign(localizeUrl(window.location.href, { locale }).href);
    } catch {
      // Keep the menu open so a failed request can be retried.
    } finally {
      setBusy(false);
    }
  }

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={m.sidebar_account_menu()}
      onClick={() => {
        setOpen((current) => !current);
        setView("account");
      }}
      className={cn(
        "flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff]",
        collapsed
          ? "size-[46px] justify-center rounded-xl border border-[#d5d7da] bg-[#f2f3f4]"
          : "h-[58px] w-full gap-2.5 rounded-[10px] p-2 text-left hover:bg-[#111111]",
      )}
    >
      {collapsed ? (
        <UserRound aria-hidden="true" className="size-[25px] text-[#a6a9ae]" strokeWidth={2} />
      ) : (
        <>
          <span className="flex size-[34px] shrink-0 items-center justify-center rounded-[9px] border border-[#d5d7da] bg-[#f2f3f4]">
            <UserRound aria-hidden="true" className="size-[18px] text-[#a6a9ae]" strokeWidth={2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-white">{user.name}</span>
            <span className="block truncate text-[11px] font-medium text-[#7e7e7e]">
              {user.email}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn("size-4 text-[#a7a7a7] transition-transform", open && "rotate-180")}
          />
        </>
      )}
    </button>
  );

  return (
    <>
      {open ? (
        <div
          ref={menuRef}
          role="menu"
          tabIndex={-1}
          aria-label={m.sidebar_account_menu()}
          onKeyDown={handleMenuKeys}
          className={cn(
            "absolute z-50 flex min-h-[310px] w-60 flex-col gap-1 rounded-xl border border-[#d9dee5] bg-white p-2.5 text-[#1f2937] shadow-[0_10px_28px_rgba(0,0,0,0.25)]",
            collapsed ? "bottom-0 left-[68px]" : "bottom-[70px] left-0",
          )}
        >
          <AccountMenuContent
            busy={busy}
            onSelectLocale={(locale) => void selectLocale(locale)}
            onSignOut={() => void signOut()}
            setView={setView}
            user={user}
            view={view}
          />
        </div>
      ) : null}
      {collapsed ? (
        <CollapsedTooltip label={m.sidebar_account_menu()}>{trigger}</CollapsedTooltip>
      ) : (
        trigger
      )}
    </>
  );
}
