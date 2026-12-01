import { SampleCircle } from "@/components/loading/loading";
import styles from "./steps.module.css";

/** `Rows` that have not loaded: as many as there are titles. */
export function RowsSample({
  titles,
  picture = false,
}: {
  titles: readonly string[];
  picture?: boolean;
}) {
  return (
    <div className={`${styles.rows} ${styles.sample}`}>
      {titles.map((title) => (
        <div key={title} className={styles.row}>
          <SampleCircle size={picture ? 36 : 20} />
          <span className={styles.text}>
            <span className={styles.title}>{title}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** A `Hero` that has not loaded. */
export function HeroSample() {
  return (
    <div className={styles.hero}>
      <SampleCircle size={88} />
      <p className={styles.heroTitle}>Filler name</p>
      <span />
    </div>
  );
}
