"use client";

import { useState } from "react";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { LogList } from "@/components/moderation/log-list";
import { keysOf } from "@/lib/records";
import { fetchLog } from "./api";
import styles from "./moderation.module.css";
import { People } from "./people";
import { ReportsQueue } from "./reports-queue";

const VIEWS = {
  reports: { label: "Reports", view: () => <ReportsQueue /> },
  people: { label: "People", view: () => <People /> },
  log: {
    label: "Log",
    view: () => (
      <div className={styles.surface}>
        <LogList load={fetchLog} empty="Nothing has been done yet." rooms />
      </div>
    ),
  },
};

const OPTIONS = keysOf(VIEWS).map((value) => ({ value, label: VIEWS[value].label }));

/** The staff's page. Chat is its first section. */
export function ModerationPage() {
  const [view, setView] = useState<keyof typeof VIEWS>("reports");
  return (
    <main className={styles.frame}>
      <div className={styles.page}>
        <h1 className={styles.title}>Moderation</h1>
        <section className={styles.section} aria-labelledby="moderation-chat">
          <div className={styles.sectionHead}>
            <h2 id="moderation-chat" className={styles.sectionTitle}>
              Chat
            </h2>
            <SegmentedControl
              label="Chat moderation"
              options={OPTIONS}
              value={view}
              onValueChange={(next) => setView(next as keyof typeof VIEWS)}
            />
          </div>
          {VIEWS[view].view()}
        </section>
      </div>
    </main>
  );
}
