"use client";

import type { ChatRoom } from "@dexera/api-client";
import { CrownIcon, Delete02Icon, UserMultipleIcon } from "@hugeicons/core-free-icons";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Icon } from "@/components/icon/icon";
import { Commit, type Plan } from "@/components/moderation/commit";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { Hero, Points, RowButton, Rows } from "@/components/steps/steps";
import { avatarSrc } from "@/lib/account";
import { useFetched } from "@/lib/use-fetched";
import { deleteRoom, fetchPeople, leaveRoom, moderate } from "./api";
import { portrait } from "./room-person";
import type { Candidate } from "./room-tools";

/** An owner leaves by saying first what becomes of the room. */
export function FateStep({ onGive, onDelete }: { onGive: () => void; onDelete: () => void }) {
  return (
    <Rows label="What becomes of the room">
      <RowButton
        icon={UserMultipleIcon}
        title="Give it to someone"
        detail="Everything stays, under a new owner"
        onClick={onGive}
      />
      <RowButton
        icon={Delete02Icon}
        tone="danger"
        title="Delete it"
        detail="For everyone, with every message"
        onClick={onDelete}
      />
    </Rows>
  );
}

/** Who gets it: its moderators first, then whoever wrote lately. */
export function HeirStep({
  room,
  recent,
  onHeir,
}: {
  room: ChatRoom;
  recent: readonly Candidate[];
  onHeir: (heir: Candidate) => void;
}) {
  const { state, reload } = useFetched(
    (signal) => fetchPeople(room.id, signal),
    "The room's people could not load.",
  );
  return (
    <FetchedView state={state} label="Loading people" onRetry={reload}>
      {({ people }) => {
        const listed = new Set(people.map(({ id }) => id));
        const candidates: Candidate[] = [
          ...people.filter(({ actions }) => actions.includes("transfer")),
          ...recent.filter(({ id }) => !listed.has(id)),
        ].slice(0, 12);
        if (candidates.length === 0)
          return (
            <p className={list.empty}>
              Nobody else is here yet. Once someone writes, you can choose them.
            </p>
          );
        return (
          <Rows label="New owner">
            {candidates.map((person) => (
              <RowButton
                key={person.id}
                picture={<Avatar name={person.name} {...avatarSrc(person.avatar)} aria-hidden />}
                title={person.name}
                onClick={() => onHeir(person)}
              />
            ))}
          </Rows>
        );
      }}
    </FetchedView>
  );
}

/** Giving the room to someone and leaving it. */
export function GiveStep({
  room,
  heir,
  onLeft,
}: {
  room: ChatRoom;
  heir: Candidate;
  onLeft: () => void;
}) {
  return (
    <div className={list.stack}>
      <Hero picture={portrait(heir)} mark={CrownIcon} tone="warning" title={heir.name} />
      <Points items={["They become the owner", "Every message stays", "You leave the room"]} />
      <Commit
        plan={{
          key: heir.id,
          tone: "warning",
          hold: true,
          icon: CrownIcon,
          text: "Only they can give it back.",
          label: "Give it and leave",
          done: "Given",
          run: async () => {
            await moderate(room.id, heir.id, { action: "transfer", reason: "" });
            await leaveRoom(room.id);
          },
        }}
        onDone={onLeft}
      />
    </div>
  );
}

/** Deleting the room. */
export function DeleteStep({ room, onDeleted }: { room: ChatRoom; onDeleted: () => void }) {
  const plan: Plan<void> = {
    key: "delete",
    tone: "danger",
    hold: true,
    icon: Delete02Icon,
    text: `${room.name} and every message in it go, for everyone. This can't be undone.`,
    label: "Delete room",
    done: "Deleted",
    run: () => deleteRoom(room.id),
  };
  return (
    <div className={list.stack}>
      <Hero
        picture={
          <span className={list.bigMark}>
            <Icon icon={UserMultipleIcon} size={32} />
          </span>
        }
        mark={Delete02Icon}
        tone="danger"
        title={room.name}
      />
      <Commit plan={plan} onDone={onDeleted} />
    </div>
  );
}
