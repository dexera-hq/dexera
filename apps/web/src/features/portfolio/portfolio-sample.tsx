import { SampleCircle, SampleRows } from "@/components/loading/loading";
import panels from "./analytics.module.css";
import performance from "./performance.module.css";
import styles from "./portfolio.module.css";

const SECTIONS = ["Overview", "Positions", "Analysis", "History"];
const METRICS = ["Equity", "Realized P&L", "Unrealized P&L", "Drawdown"];

const Rows = () => (
  <div>
    <SampleRows row={styles.sampleRow} icon={<SampleCircle size={28} />}>
      <span>Filler for a row</span>
    </SampleRows>
  </div>
);

const METERS = ["First", "Second", "Third", "Fourth"];

/** A panel's title, figures, and a ring beside its rows or a chart. */
function Panel({ title, ring = false }: { title: string; ring?: boolean }) {
  return (
    <section className={panels.panel}>
      <h2>{title}</h2>
      <div className={styles.sampleFigures}>
        {METERS.map((label) => (
          <div key={label}>
            <span className={performance.label}>{label}</span>
            <p>Amount</p>
          </div>
        ))}
      </div>
      {ring ? (
        <div className={styles.sampleRing}>
          <SampleCircle size={200} />
          <Rows />
        </div>
      ) : (
        <div skullet-block="" className={styles.sampleChart} />
      )}
    </section>
  );
}

/** The portfolio before its data, section by section. */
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
        </div>
      </section>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2>Open positions</h2>
        </div>
        <Rows />
      </div>
      <Panel title="Open exposure" ring />
      <div className={styles.analysis}>
        <div className={styles.sectionHeader}>
          <h2>Trading analysis</h2>
        </div>
        <Panel title="Closed trade stats" ring />
        <Panel title="Equity change" />
      </div>
      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <h2>Trade history</h2>
        </div>
        <Rows />
      </div>
    </div>
  );
}
