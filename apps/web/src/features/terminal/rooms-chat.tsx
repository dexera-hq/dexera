"use client";

import type { ChatRoom } from "@dexera/api-client";
import { ArrowDown01Icon, LockIcon, Search01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/icon/icon";
import { goToLogin } from "@/lib/login";
import { errorCode, failureMessage, isSignedOut } from "@/lib/web-client";
import { deleteRoom, fetchRooms } from "./api";
import { RoomConversation } from "./room-conversation";
import { CreateRoomDialog, JoinRoomDialog } from "./room-dialogs";
import { type Directory, RoomSearch } from "./room-search";
import { withoutRoom, withRoom } from "./rooms";
import styles from "./rooms.module.css";
import selector from "./selector.module.css";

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
  // screen meanwhile. Only a load that finishes counts, so an aborted one (Strict Mode runs the
  // effect twice in development) loads again.
  useEffect(() => {
    if (!searching && loaded.current) return;
    const controller = new AbortController();
    fetchRooms(controller.signal)
      .then((data) => {
        loaded.current = true;
        setDirectory({ kind: "ready", rooms: data.rooms });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        loaded.current = true;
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
  // Each opening mounts the form afresh, so it starts empty.
  const [opening, setOpening] = useState(0);
  const openForm = (next: Form) => {
    setSearching(false);
    setOpening((count) => count + 1);
    setForm(next);
  };
  const formProps = (which: Exclude<Form, null>) => ({
    open: form === which,
    // Opened by `openForm`, not a trigger, so the dialog only ever reports closing.
    onOpenChange: () => setForm(null),
    returnFocus: switcher,
  });

  // A past delete error is cleared as the search opens, so it stays in place while it fades out.
  const openSearch = () => {
    setDeleteError(null);
    setSearching(true);
  };
  const header = <RoomSwitcher ref={switcher} room={room} onClick={openSearch} />;
  return (
    <>
      {room ? (
        <RoomConversation
          key={room.id}
          room={room}
          header={header}
          returnFocus={switcher}
          onGone={() => {
            setRoom(null);
            openSearch();
          }}
        />
      ) : (
        <div className={styles.chat}>
          <div className={styles.header}>{header}</div>
          <EmptyState
            className={styles.empty}
            icon={<Icon icon={UserGroupIcon} size={20} />}
            title="No room joined"
            description="Join a public room, or create your own."
          />
        </div>
      )}
      <RoomSearch
        open={searching}
        // Opened by the switcher, not a trigger, so the dialog only ever reports closing.
        onOpenChange={() => setSearching(false)}
        directory={directory}
        onOpenRoom={enter}
        onCreate={() => openForm("create")}
        onJoin={() => openForm("join")}
        onDelete={removeRoom}
        deleteError={deleteError}
        returnFocus={switcher}
      />
      <CreateRoomDialog key={`create-${opening}`} {...formProps("create")} onCreated={enter} />
      <JoinRoomDialog key={`join-${opening}`} {...formProps("join")} onJoined={enter} />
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
        className={selector.selector}
        aria-haspopup="dialog"
        // With no room open, the visible "Choose a room" names it.
        aria-label={room ? `Room: ${room.name}. Change room` : undefined}
        onClick={onClick}
      >
        <Icon
          icon={!room ? Search01Icon : room.visibility === "private" ? LockIcon : UserGroupIcon}
          className={styles.roomIcon}
        />
        <span className={selector.label}>{room ? room.name : "Choose a room"}</span>
        <Icon icon={ArrowDown01Icon} className={styles.switcherChevron} />
      </button>
    </h3>
  );
}
