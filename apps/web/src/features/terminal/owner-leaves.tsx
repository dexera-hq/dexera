"use client";

import type { ChatRoom } from "@dexera/api-client";
import { CrownIcon, Delete02Icon } from "@hugeicons/core-free-icons";
import { useId, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Commit } from "@/components/moderation/commit";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { avatarSrc } from "@/lib/account";
import { useFetched } from "@/lib/use-fetched";
import { deleteRoom, fetchPeople, leaveRoom, moderate } from "./api";
import type { Someone } from "./room-tools";

/** Someone an owner could give the room to. */
export type Candidate = Someone & { avatar?: string | null };

/**
 * An owner leaves by saying what becomes of the room: it goes to someone chosen from its moderators
 * and those who wrote lately, or it is deleted.
 */
export function OwnerLeaves({
  room,
  recent,
  onLeft,
  onDeleted,
}: {
  room: ChatRoom;
  recent: readonly Candidate[];
  onLeft: () => void;
  onDeleted: () => void;
}) {
  const [fate, setFate] = useState("give");
  const [heir, setHeir] = useState<string | null>(null);
  const group = useId();
  const { state, reload } = useFetched(
    (signal) => fetchPeople(room.id, signal),
    "The room's people could not load.",
  );
  return (
    <div className={list.stack}>
      <SegmentedControl
        label="What becomes of the room"
        options={[
          { value: "give", label: "Give it to someone" },
          { value: "delete", label: "Delete it" },
        ]}
        value={fate}
        onValueChange={setFate}
      />
      {fate === "give" && (
        <FetchedView state={state} label="Loading people" onRetry={reload}>
          {({ people }) => {
            const known = new Map<string, Candidate>();
            for (const person of people)
              if (person.actions.includes("transfer")) known.set(person.id, person);
            const listed = new Set(people.map(({ id }) => id));
            for (const person of recent) if (!listed.has(person.id)) known.set(person.id, person);
            const candidates = [...known.values()].slice(0, 12);
            const chosen = candidates.find(({ id }) => id === heir);
            if (candidates.length === 0)
              return (
                <p className={list.empty}>
                  Nobody else is here yet. Once someone writes, you can choose them.
                </p>
              );
            return (
              <div className={list.stack}>
                <fieldset className={list.choices} aria-label="New owner">
                  {candidates.map((person) => (
                    <label key={person.id} className={list.tile}>
                      <input
                        type="radio"
                        name={group}
                        checked={heir === person.id}
                        onChange={() => setHeir(person.id)}
                      />
                      <Avatar
                        size="lg"
                        name={person.name}
                        {...avatarSrc(person.avatar)}
                        aria-hidden
                      />
                      {person.name}
                    </label>
                  ))}
                </fieldset>
                <Commit
                  plan={
                    chosen
                      ? {
                          key: chosen.id,
                          tone: "warning",
                          hold: true,
                          icon: CrownIcon,
                          text: `${chosen.name} becomes the owner, every message stays, and you leave. Only they can give it back.`,
                          label: "Give it and leave",
                          done: "Given",
                          run: async () => {
                            await moderate(room.id, chosen.id, { action: "transfer", reason: "" });
                            await leaveRoom(room.id);
                          },
                        }
                      : null
                  }
                  onDone={onLeft}
                />
              </div>
            );
          }}
        </FetchedView>
      )}
      <Commit plan={fate === "delete" ? deletion(room) : null} onDone={onDeleted} />
    </div>
  );
}

/** Deleting a room, as what a commit panel does. */
export const deletion = (room: ChatRoom) => ({
  key: "delete",
  tone: "danger" as const,
  hold: true,
  icon: Delete02Icon,
  text: `${room.name} and every message in it go, for everyone. This can't be undone.`,
  label: "Delete room",
  done: "Deleted",
  run: () => deleteRoom(room.id),
});
