import {
  ArrowDownRight01Icon,
  ArrowUpRight01Icon,
  MinusSignIcon,
} from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icon/icon";
import styles from "./change-indicator.module.css";
import { pnlTone } from "./colors";

/** How much something moved, in percent. */
export function ChangeIndicator({ percent }: { percent: number }) {
  const rounded = Number(percent.toFixed(2));
  const size = `${Math.abs(rounded).toFixed(2)}%`;
  return (
    <span
      className={styles.change}
      data-pnl={pnlTone(rounded)}
      aria-label={`${rounded > 0 ? "Increase" : rounded < 0 ? "Decrease" : "No change"}: ${size}`}
    >
      <Icon
        icon={rounded > 0 ? ArrowUpRight01Icon : rounded < 0 ? ArrowDownRight01Icon : MinusSignIcon}
        size={14}
      />
      <span>{size}</span>
    </span>
  );
}
