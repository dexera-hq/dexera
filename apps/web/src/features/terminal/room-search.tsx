"use client";

import type { ChatRoom } from "@dexera/api-client";
import { Add01Icon, LockIcon, Login01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMemo } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { type CommandItem, CommandPalette } from "@/components/arc/command-palette/command-palette";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { DeleteButton } from "@/components/rare/delete-button/delete-button";
import styles from "./rooms.module.css";

/** The rooms the search lists, or why it can't. */
export type Directory =
  | { kind: "loading" }
  | { kind: "ready"; rooms: readonly ChatRoom[] }
  | { kind: "error"; message: string };

const PRIVATE = "Your private rooms";
const PUBLIC = "Public rooms";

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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  directory: Directory;
  onOpenRoom: (room: ChatRoom) => void;
  onCreate: () => void;
  onJoin: () => void;
  onDelete: (room: ChatRoom) => void;
  deleteError: string | null;
}) {
  const rooms = directory.kind === "ready" ? directory.rooms : [];
  const items = useMemo<CommandItem[]>(
    () =>
      rooms.map((room) => ({
        id: room.id,
        label: room.name,
        group: room.visibility === "private" ? PRIVATE : PUBLIC,
        keywords: [room.visibility],
        icon: (
          <HugeiconsIcon
            icon={room.visibility === "private" ? LockIcon : UserGroupIcon}
            size={16}
            strokeWidth={1.75}
          />
        ),
        action: room.owned ? (
          <DeleteButton
            size="sm"
            variant="ghost"
            label={`Delete ${room.name}`}
            confirmLabel={`Delete ${room.name} and its messages for everyone`}
            onConfirm={() => onDelete(room)}
          />
        ) : undefined,
      })),
    [rooms, onDelete],
  );
  const empty =
    directory.kind === "loading"
      ? { title: "Loading rooms", description: "" }
      : directory.kind === "error"
        ? { title: directory.message, description: "Open the search again to retry." }
        : rooms.length === 0
          ? { title: "No rooms yet", description: "Create the first one." }
          : { title: "No matching rooms", description: "Try another name." };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Rooms" className={styles.searchDialog} flush>
        <CommandPalette
          className={styles.palette}
          items={items}
          label="Search rooms"
          placeholder="Room name"
          resultsLabel="Rooms"
          emptyTitle={empty.title}
          emptyDescription={empty.description}
          autoFocus
          onSelect={(item) => {
            const room = rooms.find((entry) => entry.id === item.id);
            if (room) onOpenRoom(room);
          }}
          filters={
            <div className={styles.searchActions}>
              <Button type="button" variant="secondary" size="sm" onClick={onCreate}>
                <HugeiconsIcon icon={Add01Icon} size={16} strokeWidth={1.75} aria-hidden />
                Create room
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onJoin}>
                <HugeiconsIcon icon={Login01Icon} size={16} strokeWidth={1.75} aria-hidden />
                Join private room
              </Button>
              {deleteError && (
                <Alert tone="danger" title={deleteError} className={styles.searchError} />
              )}
            </div>
          }
        />
      </DialogContent>
    </Dialog>
  );
}
