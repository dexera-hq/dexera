"use client";

import { type ReactNode, useId, useState } from "react";
import { GooeyNav, gooeyPanelId, gooeyTabId } from "@/components/rare/gooey-nav/gooey-nav";
import styles from "./terminal.module.css";

export type PanelTab = { id: string; label: string; content: ReactNode };

/**
 * The tabbed tool panel beside the chart. Each tab is one self-contained component; every
 * panel stays mounted, so switching tabs keeps a conversation or a scroll position.
 */
export function SidePanel({
  tabs,
  activeTab,
  onTabChange,
}: {
  tabs: readonly PanelTab[];
  activeTab?: string;
  onTabChange?: (id: string) => void;
}) {
  const prefix = useId();
  const [internal, setInternal] = useState(tabs[0]?.id ?? "");
  const active = activeTab ?? internal;
  const setActive = onTabChange ?? setInternal;
  return (
    <aside className={styles.side} aria-label="Tools">
      <div className={styles.sideBar}>
        <GooeyNav
          label="Tools"
          idPrefix={prefix}
          items={tabs.map(({ id, label }) => ({ id, label }))}
          value={active}
          onValueChange={setActive}
        />
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={gooeyPanelId(prefix, tab.id)}
          aria-labelledby={gooeyTabId(prefix, tab.id)}
          hidden={tab.id !== active}
          className={styles.tabPanel}
        >
          {tab.content}
        </div>
      ))}
    </aside>
  );
}
