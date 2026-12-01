import type { ReportReason } from "@dexera/api-client";
import {
  Alert02Icon,
  AngryIcon,
  EyeOffIcon,
  FireIcon,
  HelpCircleIcon,
  LegalHammerIcon,
  MaskIcon,
  MoneyBag02Icon,
  SpamIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { Icon } from "@/components/icon/icon";
import { reasonLabel } from "./copy";
import styles from "./reason.module.css";

export const REASON_ICONS: Record<ReportReason, IconSvgElement> = {
  spam: SpamIcon,
  scam: MoneyBag02Icon,
  harassment: AngryIcon,
  hate: FireIcon,
  sexual: EyeOffIcon,
  violence: Alert02Icon,
  illegal: LegalHammerIcon,
  impersonation: MaskIcon,
  other: HelpCircleIcon,
};

/** Why something was reported, with its glyph. */
export function Reason({ reason }: { reason: ReportReason }) {
  return (
    <span className={styles.reason}>
      <Icon icon={REASON_ICONS[reason]} size={14} />
      {reasonLabel(reason)}
    </span>
  );
}
