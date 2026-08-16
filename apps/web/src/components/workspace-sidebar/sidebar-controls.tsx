import { type LucideIcon } from "lucide-react";
import { type ReactElement, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { Tooltip } from "@/components/motion/tooltip";
import { cn } from "@/lib/utils";

export function CollapsedTooltip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip
      content={label}
      side="right"
      wrapperClassName="w-full justify-center"
      className="border-[#303030] bg-[#151515] text-white"
    >
      {children}
    </Tooltip>
  );
}

export function SidebarItem({
  active = false,
  collapsed,
  href,
  icon: Icon,
  label,
}: {
  active?: boolean;
  collapsed: boolean;
  href?: string;
  icon: LucideIcon;
  label: string;
}) {
  const className = cn(
    "group flex h-[42px] items-center rounded-[9px] text-left transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff]",
    collapsed ? "w-12 justify-center" : "w-full gap-3 px-3",
    active ? "bg-[#202020] text-white" : "bg-transparent text-[#c7c7c7] hover:bg-[#151515]",
  );
  const content = (
    <>
      <Icon
        aria-hidden="true"
        className={cn("size-[19px] shrink-0", active ? "text-[#0b6dff]" : "text-[#a7a7a7]")}
        strokeWidth={active ? 2.4 : 1.8}
      />
      {collapsed ? null : (
        <span className={cn("text-sm", active ? "font-semibold" : "font-medium")}>{label}</span>
      )}
    </>
  );
  const item = href ? (
    <Link
      to={href}
      className={className}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
    >
      {content}
    </Link>
  ) : (
    <button
      type="button"
      className={className}
      aria-disabled="true"
      aria-label={collapsed ? label : undefined}
      onClick={() => undefined}
    >
      {content}
    </button>
  );

  return collapsed ? <CollapsedTooltip label={label}>{item}</CollapsedTooltip> : item;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="w-full px-2.5 pb-[5px] pt-3.5 text-[10px] font-bold tracking-[0.08em] text-[#686868]">
      {children}
    </div>
  );
}

export function SidebarUtility({
  collapsed,
  dot = false,
  icon: Icon,
  label,
}: {
  collapsed: boolean;
  dot?: boolean;
  icon: LucideIcon;
  label: string;
}) {
  const button = (
    <button
      type="button"
      aria-disabled="true"
      aria-label={collapsed ? label : undefined}
      onClick={() => undefined}
      className={cn(
        "relative flex h-[38px] items-center rounded-lg text-[#b8b8b8] hover:bg-[#151515] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff]",
        collapsed ? "w-12 justify-center" : "w-full gap-3 px-3",
      )}
    >
      <Icon aria-hidden="true" className="size-[18px] shrink-0 text-[#999999]" strokeWidth={1.8} />
      {collapsed ? null : <span className="text-[13px] font-medium">{label}</span>}
      {dot ? (
        <span
          aria-hidden="true"
          className={cn(
            "size-[7px] rounded-full bg-[#0b6dff]",
            collapsed && "absolute right-[7px] top-[3px] ring-2 ring-[#050506]",
          )}
        />
      ) : null}
    </button>
  );

  return collapsed ? <CollapsedTooltip label={label}>{button}</CollapsedTooltip> : button;
}
