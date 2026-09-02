import { useState } from "react";
import { Outlet } from "react-router-dom";

import { AnimatedSidebarInset, AnimatedSidebarProvider } from "@/components/beui/animated-sidebar";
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
    <AnimatedSidebarProvider
      open={open}
      onOpenChange={updateOpen}
      className="bg-[var(--workspace-chrome)]"
      style={{ "--sidebar-width": "17rem", "--sidebar-width-icon": "5.25rem" }}
    >
      <WorkspaceSidebar />
      <AnimatedSidebarInset
        id="workspace-content"
        className="h-dvh min-h-0 bg-[var(--workspace-chrome)] md:peer-data-[variant=inset]:m-0 md:peer-data-[variant=inset]:rounded-none md:peer-data-[variant=inset]:shadow-none"
      >
        <WorkspaceTopbar />
        <div
          data-slot="workspace-route-content"
          className="min-h-0 flex-1 overflow-auto bg-background md:mr-2 md:mb-2 md:rounded-xl lg:overflow-hidden"
        >
          <Outlet />
        </div>
      </AnimatedSidebarInset>
    </AnimatedSidebarProvider>
  );
}
