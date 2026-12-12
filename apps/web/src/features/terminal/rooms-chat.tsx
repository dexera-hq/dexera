"use client";

import type { ChatRoom, InstrumentId } from "@dexera/api-client";
import {
  ArrowDown01Icon,
  Search01Icon,
  SquareLock02Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/icon/icon";
import { deleteRoom } from "@/lib/chat-api";
import { leaveIfSignedOut } from "@/lib/login";
import type { MarketCatalog } from "@/lib/market-format";
import { errorCode, failureMessage } from "@/lib/web-client";
import { fetchRooms, returnToRoom } from "./api";
import { RoomConversation } from "./room-conversation";
import { CreateRoomDialog, JoinRoomDialog } from "./room-dialogs";
import { type Directory, RoomSearch } from "./room-search";
import { withoutRoom, withRoom } from "./rooms";
import styles from "./rooms.module.css";
import selector from "./selector.module.css";

type Form = "create" | "join" | null;

/** Until the directory loads, channel pings name no room. */
const NO_ROOMS: readonly ChatRoom[] = [];

/**
 * Chat with other people, beside Era. The header's room switcher opens the room search (the
 * person's private rooms, public rooms, and creating or joining one); the open room's
 * conversation fills the rest.
 */
export function RoomsChat({
  catalog,
  onSelectInstrument,
}: {
  catalog: MarketCatalog;
  onSelectInstrument: (id: InstrumentId) => void;
}) {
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
        if (leaveIfSignedOut(error)) return;
        setDirectory((current) =>
          current.kind === "ready"
            ? current
            : { kind: "error", message: failureMessage(error, "Rooms could not load.") },
        );
      });
    return () => controller.abort();
  }, [searching]);

  const list = useCallback(
    (change: (rooms: readonly ChatRoom[]) => readonly ChatRoom[]) =>
      setDirectory((current) =>
        current.kind === "ready" ? { ...current, rooms: change(current.rooms) } : current,
      ),
    [],
  );

  const enter = useCallback(
    (next: ChatRoom) => {
      list((rooms) => withRoom(rooms, next));
      setSearching(false);
      setRoom(next);
    },
    [list],
  );

  // What the person may do in a room changed. It opens nothing.
  const update = useCallback(
    (next: ChatRoom) => {
      list((rooms) => withRoom(rooms, next));
      setRoom((current) => (current?.id === next.id ? next : current));
    },
    [list],
  );

  // Choosing a room the person left brings them back to it first.
  const choose = useCallback(
    (next: ChatRoom) => {
      if (!next.left) return enter(next);
      setDeleteError(null);
      returnToRoom(next.id).then(enter, (failure: unknown) => {
        if (leaveIfSignedOut(failure)) return;
        setDeleteError(failureMessage(failure, "You couldn't come back to the room."));
      });
    },
    [enter],
  );

  // The room's delete button has already asked; the room leaves the search once it is gone, and a
  // room already gone counts as deleted.
  const removeRoom = useCallback(async (target: ChatRoom) => {
    setDeleteError(null);
    try {
      await deleteRoom(target.id);
    } catch (failure) {
      if (leaveIfSignedOut(failure)) return;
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
          rooms={directory.kind === "ready" ? directory.rooms : NO_ROOMS}
          catalog={catalog}
          onSelectInstrument={onSelectInstrument}
          onOpenRoom={choose}
          header={header}
          returnFocus={switcher}
          onGone={() => {
            setRoom(null);
            openSearch();
          }}
          onRoom={update}
          onLeft={(left) => {
            setRoom(null);
            // A public room stays, among those left; a private one needs its password again.
            list((rooms) =>
              left.visibility === "public"
                ? withRoom(rooms, { ...left, left: true, moderates: false })
                : withoutRoom(rooms, left.id),
            );
          }}
          onDeleted={(gone) => {
            setRoom(null);
            list((rooms) => withoutRoom(rooms, gone.id));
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
        onOpenRoom={choose}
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
          icon={
            !room ? Search01Icon : room.visibility === "private" ? SquareLock02Icon : UserGroupIcon
          }
          className={styles.roomIcon}
        />
        <span className={selector.label}>{room ? room.name : "Choose a room"}</span>
        <Icon icon={ArrowDown01Icon} className={styles.switcherChevron} />
      </button>
    </h3>
  );
}
