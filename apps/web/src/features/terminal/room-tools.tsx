"use client";

import type { AccountId, ChatRoom } from "@dexera/api-client";
import {
  Delete02Icon,
  Flag03Icon,
  LegalDocument01Icon,
  Logout03Icon,
  MoreHorizontalIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import type { RefObject } from "react";
import { Button } from "@/components/arc/button/button";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { Icon } from "@/components/icon/icon";
import { focusOnClose } from "@/lib/focus";
import styles from "./rooms.module.css";

/** Someone, as much of them as a dialog names. */
export type Someone = { id: AccountId; name: string };

/** Someone, with their picture. */
export type Candidate = Someone & { avatar?: string | null };

/** What a report is about. */
export type Reported =
  | { kind: "message"; message: number; author: Candidate; body: string; sentAt: number }
  | { kind: "person"; person: Someone }
  | { kind: "room" };

/** A dialog about the room, one at a time. */
export type RoomDialog =
  | { kind: "people" }
  | { kind: "reports" }
  | { kind: "log" }
  | { kind: "leave" }
  | { kind: "delete" }
  | { kind: "person"; person: Someone }
  | { kind: "remove_message"; message: number; author: string }
  | { kind: "report"; about: Reported };

/** The room's menu, beside its name. */
export function RoomMenu({
  room,
  trigger,
  onOpen,
}: {
  room: ChatRoom;
  trigger: RefObject<HTMLButtonElement | null>;
  onOpen: (dialog: RoomDialog) => void;
}) {
  return (
    <DropdownMenu
      label={`Room options for ${room.name}`}
      onCloseAutoFocus={(event) => focusOnClose(event, trigger.current)}
      trigger={
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          size="sm"
          className={styles.iconButton}
          aria-label={`Room options for ${room.name}`}
        >
          <Icon icon={MoreHorizontalIcon} />
        </Button>
      }
      items={[
        {
          label: "People",
          icon: <Icon icon={UserMultipleIcon} />,
          onSelect: () => onOpen({ kind: "people" }),
        },
        ...(room.moderates
          ? [
              {
                label: "Reported messages",
                icon: <Icon icon={Flag03Icon} />,
                onSelect: () => onOpen({ kind: "reports" }),
              },
              {
                label: "Moderation log",
                icon: <Icon icon={LegalDocument01Icon} />,
                onSelect: () => onOpen({ kind: "log" }),
              },
            ]
          : []),
        ...(room.owned
          ? []
          : [
              {
                label: "Report room",
                icon: <Icon icon={Flag03Icon} />,
                onSelect: () => onOpen({ kind: "report", about: { kind: "room" } }),
              },
            ]),
        {
          label: "Leave room",
          icon: <Icon icon={Logout03Icon} />,
          separatorBefore: true,
          onSelect: () => onOpen({ kind: "leave" }),
        },
        ...(room.owned
          ? [
              {
                label: "Delete room",
                icon: <Icon icon={Delete02Icon} />,
                destructive: true,
                onSelect: () => onOpen({ kind: "delete" }),
              },
            ]
          : []),
      ]}
    />
  );
}

/** How many messages shown here are reported, beside the menu. Opens them. */
export function ReportedPill({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      className={styles.reportedPill}
      aria-label={`Review ${count} reported ${count === 1 ? "message" : "messages"}`}
      onClick={onOpen}
    >
      <Icon icon={Flag03Icon} size={14} />
      <span aria-hidden>{count}</span>
    </button>
  );
}
