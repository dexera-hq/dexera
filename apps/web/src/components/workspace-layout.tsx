import { useState } from "react";
import { Outlet } from "react-router-dom";

import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { WorkspaceSidebar } from "@/components/workspace-sidebar";
import { WorkspaceTopbar } from "@/components/workspace-topbar";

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
      <SidebarInset
        id="workspace-content"
        className="h-dvh min-h-0 min-w-0 overflow-hidden bg-[#f5f5f2]"
      >
        <WorkspaceTopbar />
        <div className="min-h-0 flex-1 overflow-auto lg:overflow-hidden">
          <Outlet />
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
