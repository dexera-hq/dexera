import { Button } from "@/components/arc/button/button";
import type { usePaged } from "@/lib/use-paged";
import styles from "./moderation.module.css";

/** Under a list that loads a page at a time: its next page, and why that failed. */
export function LoadOlder({
  older: { pending, problem, more, load },
  children,
}: {
  older: ReturnType<typeof usePaged>["older"];
  children: string;
}) {
  return (
    <>
      {problem && (
        <p className={styles.empty} role="alert">
          {problem}
        </p>
      )}
      {more && (
        <div className={styles.more}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            loading={pending}
            onClick={() => void load()}
          >
            {children}
          </Button>
        </div>
      )}
    </>
  );
}
