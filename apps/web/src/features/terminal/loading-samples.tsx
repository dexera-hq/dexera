import { SampleCircle } from "@/components/loading/loading";
import styles from "./loading-samples.module.css";
import rooms from "./rooms.module.css";

const BARS = [38, 46, 42, 55, 50, 62, 58, 70, 64, 54, 60, 48, 56, 66, 74, 68];
const LINES = [0, 1, 2, 3];

/** The plot before its candles: columns between the price and time axes. */
export function ChartSample() {
  return (
    <div className={styles.chart}>
      <div className={styles.plot}>
        {BARS.map((height, index) => (
          // A fixed list, so its place is its identity.
          <span
            key={index}
            skullet-block=""
            className={styles.bar}
            style={{ height: `${height}%` }}
          />
        ))}
      </div>
      <div className={styles.prices}>
        {LINES.map((key) => (
          <span key={key}>Price</span>
        ))}
      </div>
    </div>
  );
}

/** Messages resting on the bottom of the log, as a room's do. */
export function MessagesSample() {
  return (
    <div className={styles.log}>
      {["Filler for a short message", "Filler words for a somewhat longer message"].map((text) => (
        <div key={text} className={`${rooms.message} ${rooms.first}`}>
          <div className={rooms.avatar}>
            <SampleCircle size={36} />
          </div>
          <p className={rooms.meta}>
            <span className={rooms.author}>Someone</span>
            <span className={rooms.time}>Time</span>
          </p>
          <p className={rooms.body}>{text}</p>
        </div>
      ))}
    </div>
  );
}
