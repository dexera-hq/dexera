import { Skeleton } from "@/components/arc/skeleton/skeleton";
import styles from "./settings-list.module.css";

/** A settings group while its section loads. */
export function SettingsSkeleton() {
  return (
    <div className={styles.group}>
      <div className={styles.block}>
        <Skeleton label="Loading settings" lines={3} />
      </div>
    </div>
  );
}
