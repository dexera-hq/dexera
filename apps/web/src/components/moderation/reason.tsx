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
import { keysOf } from "@/lib/records";
import styles from "./reason.module.css";

/** Why something is reported, in the order the form offers them. */
export const REASONS: Record<ReportReason, { name: string; icon: IconSvgElement }> = {
  spam: { name: "Spam", icon: SpamIcon },
  scam: { name: "Scam or fraud", icon: MoneyBag02Icon },
  harassment: { name: "Harassment or bullying", icon: AngryIcon },
  hate: { name: "Hate", icon: FireIcon },
  sexual: { name: "Sexual content", icon: EyeOffIcon },
  violence: { name: "Violence or threats", icon: Alert02Icon },
  illegal: { name: "Something illegal", icon: LegalHammerIcon },
  impersonation: { name: "Pretending to be someone else", icon: MaskIcon },
  other: { name: "Something else", icon: HelpCircleIcon },
};

export const REASON_LIST = keysOf(REASONS);

/** Why something was reported, with its glyph. */
export function Reason({ reason }: { reason: ReportReason }) {
  const { name, icon } = REASONS[reason];
  return (
    <span className={styles.reason}>
      <Icon icon={icon} size={14} />
      {name}
    </span>
  );
}
