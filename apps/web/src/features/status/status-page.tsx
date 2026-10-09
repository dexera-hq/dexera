import { HealthCheck } from "./health-check";
import styles from "./status.module.css";

export function StatusPage() {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Status</h1>
      <section aria-labelledby="api-heading" className={styles.panel}>
        <h2 id="api-heading" className={styles.heading}>
          API connection
        </h2>
        <p className={styles.lede}>Checks the path from the web application to the Rust API.</p>
        <HealthCheck />
      </section>
    </main>
  );
}
