import type { AccountId, AvatarId } from "@dexera/api-client";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import type { ReactNode } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Icon } from "@/components/icon/icon";
import { avatarSrc } from "@/lib/account";
import styles from "./moderation.module.css";

/** Someone, as much of them as a dialog names. */
export type Someone = { id: AccountId; name: string };

/** Someone, with their picture. */
export type Pictured = { name: string; avatar?: AvatarId | null | undefined };

/** Someone's picture beside their name, which says who it is. */
export function Portrait({
  person,
  size = "md",
}: {
  person: Pictured;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  return <Avatar size={size} name={person.name} {...avatarSrc(person.avatar)} aria-hidden />;
}

/** Someone's row, which opens who they are. `children` is what they are, under their name. */
export function PersonRow({
  person,
  you = false,
  label,
  className,
  disabled = false,
  onOpen,
  children,
}: {
  person: Pictured;
  you?: boolean;
  label?: string;
  className?: string | undefined;
  disabled?: boolean;
  onOpen: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={[styles.open, className].filter(Boolean).join(" ")}
      aria-label={label}
      disabled={disabled}
      onClick={onOpen}
    >
      <Portrait person={person} />
      <span className={styles.text}>
        <span className={styles.name}>
          {person.name}
          {you && <span className={styles.detail}>You</span>}
        </span>
        {children}
      </span>
      {!disabled && <Icon icon={ArrowRight01Icon} />}
    </button>
  );
}
