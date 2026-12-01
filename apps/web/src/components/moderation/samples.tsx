import { Badge } from "@/components/arc/badge/badge";
import { SampleCircle } from "@/components/loading/loading";
import styles from "./moderation.module.css";

const ROWS = [0, 1, 2];

/** Someone in a list, with what they are under their name. */
export function Person({ standing }: { standing: boolean }) {
  return (
    <div className={styles.open}>
      <SampleCircle size={36} />
      <span className={styles.text}>
        <span className={styles.name}>Filler name</span>
        {standing && (
          <span className={styles.badges}>
            <Badge size="sm">Filler</Badge>
          </span>
        )}
      </span>
    </div>
  );
}

/** People in their groups: who runs it, with what they are, then the rest. */
export function PeopleSample() {
  return (
    <div>
      <p className={styles.group}>Filler group</p>
      <div className={`${styles.list} ${styles.bleed}`}>
        <Person standing />
      </div>
      <p className={styles.group}>Filler group</p>
      <div className={`${styles.list} ${styles.bleed}`}>
        <Person standing={false} />
        <Person standing={false} />
      </div>
    </div>
  );
}

/** Reported messages, each under who wrote it. */
export function ReportsSample() {
  return (
    <div className={styles.list}>
      {ROWS.slice(0, 2).map((row) => (
        <div key={row} className={styles.report}>
          <div className={styles.reportHead}>
            <div className={`${styles.open} ${styles.bleed}`}>
              <SampleCircle size={36} />
              <span className={styles.text}>
                <span className={styles.name}>Filler name</span>
                <span className={styles.detail}>Filler reason</span>
              </span>
            </div>
          </div>
          <p className={styles.quote}>Filler for a message</p>
        </div>
      ))}
    </div>
  );
}

/** The log: a day, then its entries. Arc's own classes are sticky, which would cover it. */
export function LogSample() {
  return (
    <div className={styles.logSample}>
      <p className={styles.logDay}>Filler day</p>
      {ROWS.map((row) => (
        <div key={row} className={styles.logEntry}>
          <SampleCircle size={28} />
          <span className={styles.text}>
            <span className={styles.logTitle}>Filler for what somebody did</span>
            <span className={styles.logMeta}>Filler detail</span>
          </span>
        </div>
      ))}
    </div>
  );
}
