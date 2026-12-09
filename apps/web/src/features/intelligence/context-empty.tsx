"use client";

import { ChartLineData02Icon } from "@hugeicons/core-free-icons";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/icon/icon";
import styles from "./context.module.css";

/** A context tab with nothing to show yet says so in the middle of its room. */
export function ContextEmpty({ title, description }: { title: string; description: string }) {
  return (
    <div className={styles.empty}>
      <EmptyState
        icon={<Icon icon={ChartLineData02Icon} size={24} />}
        title={title}
        description={description}
      />
    </div>
  );
}
