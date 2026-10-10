"use client";

import type { ChatRoom } from "@dexera/api-client";
import { ArrowDown01Icon, LockIcon, Search01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { goToLogin } from "@/lib/login";
import { errorCode, failureMessage, isSignedOut } from "@/lib/web-client";
import { deleteRoom, fetchRooms } from "./api";
import { RoomConversation } from "./room-conversation";
import { CreateRoomDialog, JoinRoomDialog } from "./room-dialogs";
import { type Directory, RoomSearch } from "./room-search";
import { withoutRoom, withRoom } from "./rooms";
import styles from "./rooms.module.css";

type Form = "create" | "join" | null;

/**
 * Chat with other people, beside Era. The header's room switcher opens the room search (the
 * person's private rooms, public rooms, and creating or joining one); the open room's
 * conversation fills the rest.
 */
export function RoomsChat() {
  const [room, setRoom] = useState<ChatRoom | null>(null);
  const [searching, setSearching] = useState(false);
  const [form, setForm] = useState<Form>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [directory, setDirectory] = useState<Directory>({ kind: "loading" });
  const loaded = useRef(false);
  const switcher = useRef<HTMLButtonElement>(null);

  // Loads once ahead of time and again each time the search opens, keeping the last list on
  // screen meanwhile.
  useEffect(() => {
    if (!searching && loaded.current) return;
    loaded.current = true;
    const controller = new AbortController();
    fetchRooms(controller.signal)
      .then((data) => setDirectory({ kind: "ready", rooms: data.rooms }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSignedOut(error)) return goToLogin();
        setDirectory((current) =>
          current.kind === "ready"
            ? current
            : { kind: "error", message: failureMessage(error, "Rooms could not load.") },
        );
      });
    return () => controller.abort();
  }, [searching]);

  const enter = useCallback((next: ChatRoom) => {
    setDirectory((current) =>
      current.kind === "ready" ? { ...current, rooms: withRoom(current.rooms, next) } : current,
    );
    setSearching(false);
    setRoom(next);
  }, []);

  // The room's delete button has already asked; the room leaves the search once it is gone, and a
  // room already gone counts as deleted.
  const removeRoom = useCallback(async (target: ChatRoom) => {
    setDeleteError(null);
    try {
      await deleteRoom(target.id);
    } catch (failure) {
      if (isSignedOut(failure)) return goToLogin();
      if (errorCode(failure) !== "unknown_room") {
        setDeleteError(failureMessage(failure, "The room wasn't deleted."));
        return;
      }
    }
    setDirectory((current) =>
      current.kind === "ready"
        ? { ...current, rooms: withoutRoom(current.rooms, target.id) }
        : current,
    );
    setRoom((current) => (current?.id === target.id ? null : current));
  }, []);

  // A form opens as the search closes; it returns focus to the switcher when it closes.
  const openForm = (next: Form) => {
    setSearching(false);
    setForm(next);
  };
  const formProps = (which: Exclude<Form, null>) => ({
    open: form === which,
    onOpenChange: (open: boolean) => setForm(open ? which : null),
    returnFocus: switcher,
  });

  const header = <RoomSwitcher ref={switcher} room={room} onClick={() => setSearching(true)} />;
  return (
    <>
      {room ? (
        <RoomConversation
          key={room.id}
          room={room}
          header={header}
          onGone={() => {
            setRoom(null);
            setSearching(true);
          }}
        />
      ) : (
        <div className={styles.chat}>
          <div className={styles.header}>{header}</div>
          <EmptyState
            className={styles.empty}
            icon={<HugeiconsIcon icon={UserGroupIcon} size={20} strokeWidth={1.75} aria-hidden />}
            title="No room joined"
            description="Join a public room, or create your own."
          />
        </div>
      )}
      <RoomSearch
        open={searching}
        onOpenChange={(open) => {
          setSearching(open);
          setDeleteError(null);
        }}
        directory={directory}
        onOpenRoom={enter}
        onCreate={() => openForm("create")}
        onJoin={() => openForm("join")}
        onDelete={(target) => void removeRoom(target)}
        deleteError={deleteError}
      />
      <CreateRoomDialog {...formProps("create")} onCreated={enter} />
      <JoinRoomDialog {...formProps("join")} onJoined={enter} />
    </>
  );
}

/** Names the open room and opens the room search, like the market selector does for markets. */
function RoomSwitcher({
  ref,
  room,
  onClick,
}: {
  ref: RefObject<HTMLButtonElement | null>;
  room: ChatRoom | null;
  onClick: () => void;
}) {
  return (
    <h3 className={styles.switcherHeading}>
      <button
        ref={ref}
        type="button"
        className={styles.switcher}
        aria-haspopup="dialog"
        aria-label={room ? `Room: ${room.name}. Change room` : "Choose a room"}
        onClick={onClick}
      >
        <HugeiconsIcon
          icon={!room ? Search01Icon : room.visibility === "private" ? LockIcon : UserGroupIcon}
          size={16}
          strokeWidth={1.75}
          className={styles.roomIcon}
          aria-hidden
        />
        <span className={styles.switcherLabel}>{room ? room.name : "Choose a room"}</span>
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          size={16}
          strokeWidth={1.75}
          className={styles.switcherChevron}
          aria-hidden
        />
      </button>
    </h3>
  );
}
