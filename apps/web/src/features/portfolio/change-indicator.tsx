import {
  ArrowDownRight01Icon,
  ArrowUpRight01Icon,
  MinusSignIcon,
} from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icon/icon";
import styles from "./change-indicator.module.css";
import { pnlTone } from "./colors";

export function ChangeIndicator({
  value,
  points = false,
}: {
  value: number | null;
  points?: boolean;
}) {
  const rounded = value === null ? null : Number(value.toFixed(2));
  const unit = points ? " pts" : "%";
  return (
    <span
      className={styles.change}
      data-pnl={pnlTone(rounded)}
      title={rounded === null ? "No non-zero reference in a complete previous period" : undefined}
      aria-label={
        rounded === null
          ? "Change unavailable"
          : `${rounded > 0 ? "Increase" : rounded < 0 ? "Decrease" : "No change"}: ${Math.abs(rounded).toFixed(2)}${points ? " percentage points" : " percent"}`
      }
    >
      {rounded !== null && (
        <Icon
          icon={
            rounded > 0 ? ArrowUpRight01Icon : rounded < 0 ? ArrowDownRight01Icon : MinusSignIcon
          }
          size={14}
        />
      )}
      <span>{rounded === null ? "N/A" : `${Math.abs(rounded).toFixed(2)}${unit}`}</span>
    </span>
  );
}
