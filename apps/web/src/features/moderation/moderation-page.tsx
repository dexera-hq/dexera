"use client";

import { useState } from "react";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { LogList } from "@/components/moderation/log-list";
import { fetchLog } from "./api";
import styles from "./moderation.module.css";
import { People } from "./people";
import { ReportsQueue } from "./reports-queue";

const VIEWS = [
  { value: "reports", label: "Reports" },
  { value: "people", label: "People" },
  { value: "log", label: "Log" },
];

/** The staff's page. Chat is its first section. */
export function ModerationPage() {
  const [view, setView] = useState("reports");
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
              options={VIEWS}
              value={view}
              onValueChange={setView}
            />
          </div>
          {view === "reports" && <ReportsQueue />}
          {view === "people" && <People />}
          {view === "log" && (
            <div className={styles.surface}>
              <LogList load={fetchLog} empty="Nothing has been done yet." rooms />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
