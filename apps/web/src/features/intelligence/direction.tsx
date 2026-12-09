import type { ImpactDirection } from "@dexera/api-client";
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  ArrowUpDownIcon,
  HelpCircleIcon,
} from "@hugeicons/core-free-icons";
import { Icon } from "@/components/icon/icon";
import styles from "./intelligence.module.css";
import { DIRECTION_LABELS } from "./labels";

/** Each direction's arrow, wherever a lean or an outlook is drawn. */
export const DIRECTION_ICONS = {
  up: ArrowUp01Icon,
  down: ArrowDown01Icon,
  mixed: ArrowUpDownIcon,
  unclear: HelpCircleIcon,
} as const satisfies Record<ImpactDirection, unknown>;

/** Which way a story leans for a market, in words and its color. */
export function Direction({ direction }: { direction: ImpactDirection }) {
  return (
    <span className={styles.direction} data-direction={direction}>
      <Icon icon={DIRECTION_ICONS[direction]} size={14} aria-hidden="true" />
      {DIRECTION_LABELS[direction]}
    </span>
  );
}

/** A market's symbol with an arrow, for dense rows. */
export function Lean({ symbol, direction }: { symbol: string; direction: ImpactDirection }) {
  return (
    <span className={styles.lean} data-direction={direction}>
      <Icon icon={DIRECTION_ICONS[direction]} size={12} aria-hidden="true" />
      {symbol}
    </span>
  );
}
