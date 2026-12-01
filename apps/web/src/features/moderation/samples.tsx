import { SampleCircle } from "@/components/loading/loading";
import list from "@/components/moderation/moderation.module.css";
import { Reason } from "@/components/moderation/reason";
import { Person } from "@/components/moderation/samples";
import { RowsSample } from "@/components/steps/samples";
import styles from "./moderation.module.css";

const CARDS = [0, 1, 2, 3];

/** The queue's reports. */
export function CardsSample() {
  return (
    <div className={styles.cards}>
      {CARDS.map((card) => (
        <div key={card} className={styles.card}>
          <span className={styles.cardHead}>
            <span className={styles.cardName}>Filler name</span>
          </span>
          <span className={styles.cardBody}>Filler for a message</span>
          <span className={styles.cardFoot}>
            <Reason reason="other" />
            <span className={styles.cardRoom}>Filler room</span>
          </span>
        </div>
      ))}
    </div>
  );
}

const line = (
  <div className={styles.line}>
    <SampleCircle size={28} />
    <div className={list.text}>
      <p className={styles.lineHead}>Filler name</p>
      <p className={styles.lineBody}>Filler for a message</p>
    </div>
  </div>
);

/** A report: who it is about, what was said and what can be decided. */
export function CaseSample() {
  return (
    <div className={list.stack}>
      <div className={list.who}>
        <SampleCircle size={48} />
        <div className={list.text}>
          <p className={list.whoName}>Filler for the title of a report</p>
          <p className={list.badges}>
            <Reason reason="other" />
          </p>
        </div>
      </div>
      <div className={styles.scene}>
        {line}
        {line}
      </div>
      <div className={styles.findings}>
        <p className={list.whoName}>Filler question</p>
        <RowsSample titles={["Filler answer", "Filler", "Filler for an answer"]} />
      </div>
    </div>
  );
}

/** The staff, each with what they are. */
export function StaffSample() {
  return (
    <div className={`${list.list} ${list.bleed}`}>
      <Person standing />
      <Person standing />
    </div>
  );
}
