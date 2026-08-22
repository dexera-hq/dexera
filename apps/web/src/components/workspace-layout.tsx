import { useState } from "react";
import { Outlet } from "react-router-dom";

import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { WorkspaceSidebar } from "@/components/workspace-sidebar";
import { m } from "@/lib/i18n";

const SIDEBAR_STORAGE_KEY = "dexera.sidebar.collapsed";

function readSidebarOpen() {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) !== "true";
  } catch {
    return true;
  }
}

export function WorkspaceLayout() {
  const [open, setOpen] = useState(readSidebarOpen);

  function updateOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(!nextOpen));
    } catch {
      // Sidebar persistence is optional when storage is unavailable.
    }
  }

  return (
    <SidebarProvider open={open} onOpenChange={updateOpen}>
      <WorkspaceSidebar />
      <SidebarInset id="workspace-content" className="min-w-0 bg-[#f5f5f2]">
        <SidebarTrigger
          aria-label={m.sidebar_mobile_open()}
          className="fixed left-3 top-3 z-40 border border-[#e1e4e9] bg-white text-[#606977] shadow-sm md:hidden"
        />
        <Outlet />
      </SidebarInset>
    </SidebarProvider>
  );
}
