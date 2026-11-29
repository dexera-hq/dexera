import { SampleCircle, SampleRows } from "@/components/loading/loading";
import performance from "./performance.module.css";
import styles from "./portfolio.module.css";

const SECTIONS = ["Overview", "Positions", "Analysis", "History"];
const METRICS = ["Equity", "Realized P&L", "Unrealized P&L", "Drawdown"];

/** The portfolio's first screen before its data: toolbar, performance and open positions. */
export function PortfolioSample() {
  return (
    <div className={styles.body}>
      <div className={`${styles.toolbar} ${styles.sampleToolbar}`}>
        <div className={styles.toolbarControls}>
          <div className={styles.sectionNav}>
            {SECTIONS.map((label) => (
              <a key={label}>{label}</a>
            ))}
          </div>
          <span skullet-block="" className={styles.samplePeriods} />
        </div>
        <div className={styles.toolbarContext}>
          <p className={styles.caption}>Filler for the dates shown</p>
        </div>
      </div>
      <section className={performance.panel}>
        <div className={performance.header}>
          <div>
            <h2>Performance</h2>
            <p className={performance.range}>Filler days</p>
          </div>
        </div>
        <div className={performance.metrics}>
          {METRICS.map((label) => (
            <div key={label} className={performance.metric}>
              <span className={performance.label}>{label}</span>
              <span className={performance.summary}>
                <span>
                  <span className={styles.sampleAmount}>Amount</span>
                </span>
                <span className={`${performance.detail} ${styles.sampleChange}`}>Change</span>
              </span>
            </div>
          ))}
        </div>
        <div className={performance.chartContent}>
          <div skullet-block="" className={styles.sampleChart} />
          <div className={performance.legend}>
            <span>Filler for the period</span>
          </div>
        </div>
      </section>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2>Open positions</h2>
        </div>
        <div>
          <SampleRows row={styles.sampleRow} icon={<SampleCircle size={28} />}>
            <span>Filler for a position</span>
          </SampleRows>
        </div>
      </div>
    </div>
  );
}
