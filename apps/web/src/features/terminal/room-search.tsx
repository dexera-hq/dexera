"use client";

import type { ChatRoom } from "@dexera/api-client";
import {
  Add01Icon,
  Login01Icon,
  SquareLock02Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { type RefObject, useMemo } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import type { CommandItem } from "@/components/arc/command-palette/command-palette";
import { Dialog } from "@/components/arc/dialog/dialog";
import { CommandDialog } from "@/components/command-dialog/command-dialog";
import { Icon } from "@/components/icon/icon";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import styles from "./rooms.module.css";

/** The rooms the search lists, or why it can't. */
export type Directory =
  | { kind: "loading" }
  | { kind: "ready"; rooms: readonly ChatRoom[] }
  | { kind: "error"; message: string };

const PRIVATE = "Your private rooms";
const PUBLIC = "Public rooms";
const LEFT = "Rooms you left";
const NO_ROOMS: readonly ChatRoom[] = [];

/**
 * The room search, laid out like the market search: the person's private rooms and the public
 * rooms to filter by name, with creating and joining a room above the results. Rooms the person
 * created carry a delete button, which asks in place before deleting; `deleteError` says why the
 * last deletion failed.
 */
export function RoomSearch({
  open,
  onOpenChange,
  directory,
  onOpenRoom,
  onCreate,
  onJoin,
  onDelete,
  deleteError,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  directory: Directory;
  onOpenRoom: (room: ChatRoom) => void;
  onCreate: () => void;
  onJoin: () => void;
  onDelete: (room: ChatRoom) => Promise<void>;
  deleteError: string | null;
  /** The control that opened it, which takes focus back as it closes. */
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const rooms = directory.kind === "ready" ? directory.rooms : NO_ROOMS;
  // Made again only when the rooms change, so the palette's results hold still while the chat
  // around it renders.
  const items = useMemo<CommandItem[]>(
    () =>
      // Those left come last.
      [...rooms.filter((room) => !room.left), ...rooms.filter((room) => room.left)].map((room) => ({
        id: room.id,
        label: room.name,
        group: room.left ? LEFT : room.visibility === "private" ? PRIVATE : PUBLIC,
        icon: <Icon icon={room.visibility === "private" ? SquareLock02Icon : UserGroupIcon} />,
        action: room.owned ? (
          <DeleteButton
            size="sm"
            variant="ghost"
            label={`Delete ${room.name}`}
            confirmLabel={`Delete ${room.name} and its messages for everyone`}
            onConfirm={() => void onDelete(room)}
          />
        ) : undefined,
      })),
    [rooms, onDelete],
  );
  const empty =
    directory.kind === "error"
      ? { title: directory.message, description: "Open the search again to retry." }
      : rooms.length === 0
        ? { title: "No rooms yet", description: "Create the first one." }
        : { title: "No matching rooms", description: "Try another name." };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <CommandDialog
        title="Rooms"
        returnFocus={returnFocus}
        className={styles.palette}
        items={items}
        label="Search rooms"
        placeholder="Room name"
        resultsLabel="Rooms"
        loadingLabel={directory.kind === "loading" ? "Loading rooms" : undefined}
        emptyTitle={empty.title}
        emptyDescription={empty.description}
        onSelect={(item) => {
          const room = rooms.find((entry) => entry.id === item.id);
          if (room) onOpenRoom(room);
        }}
        filters={
          <div className={styles.searchActions}>
            <Button type="button" variant="secondary" size="sm" onClick={onCreate}>
              <Icon icon={Add01Icon} />
              Create room
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={onJoin}>
              <Icon icon={Login01Icon} />
              Join private room
            </Button>
            {deleteError && (
              <Alert tone="danger" title={deleteError} className={styles.searchError} />
            )}
          </div>
        }
      />
    </Dialog>
  );
}
