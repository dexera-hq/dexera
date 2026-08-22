import type { ReactNode } from "react";

import { useSidebar } from "@/components/ui/sidebar";

export function useSidebarExpanded() {
  const { isMobile, state } = useSidebar();
  return isMobile || state === "expanded";
}

export function AnimatedLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <span className={className}>{children}</span>;
}
