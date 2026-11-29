import type { ReactNode } from "react";
import styles from "./settings.module.css";

/** Settings on one page: the person first, then what they prefer. */
export function SettingsPage({ children }: { children: ReactNode }) {
  return (
    <main className={styles.frame}>
      <div className={styles.page}>
        <h1 className={styles.title}>Settings</h1>
        {children}
      </div>
    </main>
  );
}
