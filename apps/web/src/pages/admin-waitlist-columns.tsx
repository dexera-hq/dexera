import Globe02Icon from "@hugeicons/core-free-icons/Globe02Icon";
import Mail01Icon from "@hugeicons/core-free-icons/Mail01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";

import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { waitlistStatusLabel } from "./admin-action-labels";
import type { WaitlistRow } from "./admin-types";

const pill = "inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium";

export function AdminWaitlistPerson({ row }: { row: WaitlistRow }) {
  const [imageFailed, setImageFailed] = useState(false);
  const name = row.user?.name.trim() || row.email;
  const image = safeGoogleAvatar(row.user?.image);
  const initials = personInitials(name, row.email);

  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#eef2ff] text-[11px] font-semibold text-[#3156c8]">
        {image && !imageFailed ? (
          <img
            src={image}
            alt=""
            className="size-full object-cover"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
          />
        ) : (
          initials
        )}
      </span>
      <span className="min-w-0">
        <strong className="block truncate text-sm font-medium text-[var(--waitlist-strong)]">
          {name}
        </strong>
        <span className="block truncate text-xs text-muted-foreground">
          {row.user ? row.email : m.admin_not_registered()}
        </span>
      </span>
    </div>
  );
}

export function AdminWaitlistStatus({ row }: { row: WaitlistRow }) {
  const tone =
    row.status === "waiting"
      ? "bg-[#fff7df] text-[#8a6200]"
      : row.status === "invited"
        ? "bg-[#edf3ff] text-[#2859d7]"
        : row.status === "rejected"
          ? "bg-[#fff0f0] text-[#c42b35]"
          : "bg-[#eaf9f1] text-[#0b6b42]";
  const dot =
    row.status === "waiting"
      ? "bg-[var(--waitlist-waiting)]"
      : row.status === "invited"
        ? "bg-[var(--waitlist-invited)]"
        : row.status === "rejected"
          ? "bg-[var(--waitlist-rejected)]"
          : "bg-[var(--waitlist-granted)]";

  return (
    <span className={cn(pill, tone)}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", dot)} />
      {waitlistStatusLabel(row)}
    </span>
  );
}

export function AdminWaitlistSource({ row }: { row: WaitlistRow }) {
  const direct = row.source === "direct_invitation";
  return (
    <span
      className={cn(pill, direct ? "bg-[#f3efff] text-[#6f45c8]" : "bg-[#f2f4f6] text-[#59616b]")}
    >
      <HugeiconsIcon icon={direct ? Mail01Icon : Globe02Icon} className="size-3.5" />
      {direct ? m.admin_source_direct() : m.admin_source_public()}
    </span>
  );
}

export function AdminWaitlistAccess({ row }: { row: WaitlistRow }) {
  const positive = row.accessState === "active";
  const caution = row.accessState === "pending" || row.accessState === "expired";
  const label = {
    not_invited: m.admin_access_not_invited(),
    pending: m.admin_access_pending(),
    expired: m.admin_access_expired(),
    revoked: m.admin_access_revoked(),
    active: m.admin_access_active(),
    paused: m.admin_access_paused(),
  }[row.accessState];

  return (
    <span
      className={cn(
        pill,
        positive
          ? "bg-[#eaf9f1] text-[#0b6b42]"
          : caution
            ? "bg-[#fff7df] text-[#8a6200]"
            : "bg-[#f2f4f6] text-[#59616b]",
      )}
    >
      {label}
    </span>
  );
}

function safeGoogleAvatar(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "lh3.googleusercontent.com" ? value : null;
  } catch {
    return null;
  }
}

function personInitials(name: string, email: string) {
  const source = name === email ? (email.split("@", 1)[0] ?? "") : name;
  const parts = source.split(/[\s._-]+/u).filter(Boolean);
  const first = parts[0] ?? "DX";
  const initials = parts.length > 1 ? `${first[0]}${parts.at(-1)?.[0] ?? ""}` : first.slice(0, 2);
  return initials.toUpperCase();
}
