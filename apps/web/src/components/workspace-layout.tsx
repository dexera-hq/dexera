import { Outlet } from "react-router-dom";

import { WorkspaceSidebar } from "@/components/workspace-sidebar";

export function WorkspaceLayout() {
  return (
    <div className="flex min-h-dvh bg-[#f7f7f8] text-[#050505]">
      <WorkspaceSidebar />
      <main id="workspace-content" className="min-w-0 flex-1">
        <Outlet />
      </main>
    </div>
  );
}
