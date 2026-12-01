"use client";

import type { ChatRoom, RoomAction, RoomPerson, RoomRole } from "@dexera/api-client";
import {
  ArrowRight01Icon,
  CrownIcon,
  Flag03Icon,
  UserBlock01Icon,
  UserRemove01Icon,
} from "@hugeicons/core-free-icons";
import { useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { Icon } from "@/components/icon/icon";
import { Commit, type Plan } from "@/components/moderation/commit";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { type RoomStop, roomStops } from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import { avatarSrc } from "@/lib/account";
import { formatUntil, MINUTE_MS } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchPerson, moderate } from "./api";
import type { RoomDialog, Someone } from "./room-tools";

const ROLES: Record<RoomRole, string> = {
  member: "Member",
  moderator: "Moderator",
  owner: "Owner",
};

/** What someone is and how they stand, beside their name. */
export function Standing({ person }: { person: RoomPerson }) {
  return (
    <span className={list.badges}>
      {person.role !== "member" && <Badge size="sm">{ROLES[person.role]}</Badge>}
      {person.staff && (
        <Badge size="sm" tone="info">
          Dexera staff
        </Badge>
      )}
      {person.timed_out_until_ms != null && !person.shut_out && (
        <Badge size="sm" tone="warning">
          Timed out until {formatUntil(person.timed_out_until_ms)}
        </Badge>
      )}
      {person.shut_out && (
        <Badge size="sm" tone="danger">
          {person.shut_out === "banned" ? "Banned" : "Removed"}
        </Badge>
      )}
    </span>
  );
}

/** What moving someone to a stop of the dial means. */
function standingPlan(
  person: RoomPerson,
  stop: RoomStop,
  run: Plan<[RoomPerson, RoomAction]>["run"],
): Plan<[RoomPerson, RoomAction]> {
  const { name } = person;
  const base = { key: stop.key, tone: stop.tone, hold: false, asks: "Reason", run } as const;
  switch (stop.action) {
    case "time_out":
      return {
        ...base,
        text: `${name} can read, but not post, edit, react or type, until ${formatUntil(
          Date.now() + (stop.minutes ?? 0) * MINUTE_MS,
        )}.`,
        label: `Time out for ${stop.name}`,
        done: "Timed out",
      };
    case "remove":
      return {
        ...base,
        hold: true,
        icon: UserRemove01Icon,
        text: `${name} loses the room at once and can't come back until a moderator lets them in.`,
        label: "Remove from room",
        done: "Removed",
      };
    case "ban":
      return {
        ...base,
        hold: true,
        icon: UserBlock01Icon,
        text: `${name} loses the room at once. Only its owner or Dexera staff can let them back in.`,
        label: "Ban from room",
        done: "Banned",
      };
    default:
      return {
        ...base,
        text:
          stop.action === "readmit"
            ? `${name} may come back to the room.`
            : `${name} can take part again, at once.`,
        label: stop.action === "readmit" ? "Let back in" : "End timeout",
        done: "Done",
      };
  }
}

const RANK_ACTIONS: Record<RoomRole, RoomAction> = {
  member: "unmake_moderator",
  moderator: "make_moderator",
  owner: "transfer",
};

function rankPlan(
  person: RoomPerson,
  rank: RoomRole,
  run: Plan<[RoomPerson, RoomAction]>["run"],
): Plan<[RoomPerson, RoomAction]> {
  const { name } = person;
  const base = { key: rank, asks: "Reason", run, hold: false } as const;
  if (rank === "owner")
    return {
      ...base,
      tone: "danger",
      hold: true,
      icon: CrownIcon,
      text: `${name} becomes the owner and you become a member. Only they can give it back.`,
      label: "Give the room",
      done: "Given",
    };
  if (rank === "moderator")
    return {
      ...base,
      tone: "calm",
      text: `${name} can delete messages, time out, remove and ban members, and see reports and the log.`,
      label: "Make moderator",
      done: "Done",
    };
  return {
    ...base,
    tone: "warning",
    text: `${name} stays in the room as a member.`,
    label: "Remove as moderator",
    done: "Done",
  };
}

type Draft = { kind: "standing"; stop: number } | { kind: "rank"; rank: RoomRole } | null;

/**
 * One person in the room: where they stand, and what they are, each a control that shows the present
 * and says what a change means before it is made. Those who cannot moderate them see only who it is.
 */
export function PersonCard({
  room,
  person: { id, name },
  blocked,
  onOpen,
  onBlock,
  onActed,
}: {
  room: ChatRoom;
  person: Someone;
  blocked: boolean;
  onOpen: (dialog: RoomDialog) => void;
  onBlock: () => void;
  onActed: (person: RoomPerson, action: RoomAction) => void;
}) {
  const { state, reload } = useFetched(
    (signal) => fetchPerson(room.id, id, signal),
    "They could not load.",
  );
  return (
    <FetchedView state={state} label={`Loading ${name}`} onRetry={reload}>
      {(person) => (
        <div className={list.stack}>
          <div className={list.who}>
            <Avatar size="lg" name={person.name} {...avatarSrc(person.avatar)} aria-hidden />
            <div className={list.text}>
              <p className={list.whoName}>{person.name}</p>
              <Standing person={person} />
            </div>
          </div>
          <Controls room={room} person={person} onActed={onActed} />
          {!person.you && (
            <div className={list.actions}>
              <button
                type="button"
                className={list.open}
                onClick={() => onOpen({ kind: "report", about: { kind: "person", person } })}
              >
                <Icon icon={Flag03Icon} />
                <span className={list.text}>Report to Dexera</span>
                <Icon icon={ArrowRight01Icon} />
              </button>
              <button type="button" className={list.open} onClick={onBlock}>
                <Icon icon={UserBlock01Icon} />
                <span className={list.text}>
                  {blocked ? "Unblock" : "Block, only for you and without telling them"}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </FetchedView>
  );
}

function Controls({
  room,
  person,
  onActed,
}: {
  room: ChatRoom;
  person: RoomPerson;
  onActed: (person: RoomPerson, action: RoomAction) => void;
}) {
  const [draft, setDraft] = useState<Draft>(null);
  const { stops, current } = roomStops(person, Date.now());
  const ranks = (["member", "moderator", "owner"] as const).filter(
    (rank) => rank === person.role || person.actions.includes(RANK_ACTIONS[rank]),
  );
  const stop = draft?.kind === "standing" ? stops[draft.stop] : undefined;
  const act =
    (action: RoomAction, minutes?: number) =>
    async (reason: string): Promise<[RoomPerson, RoomAction]> => [
      await moderate(room.id, person.id, { action, reason, ...(minutes ? { minutes } : {}) }),
      action,
    ];
  const plan = stop
    ? standingPlan(person, stop, act(stop.action, stop.minutes))
    : draft?.kind === "rank"
      ? rankPlan(person, draft.rank, act(RANK_ACTIONS[draft.rank]))
      : null;
  if (stops.length < 2 && ranks.length < 2) return null;
  return (
    <>
      {stops.length > 1 && (
        <StandingDial
          label="Standing"
          stops={stops}
          value={draft?.kind === "standing" ? draft.stop : current}
          onChange={(next) => setDraft(next === current ? null : { kind: "standing", stop: next })}
        />
      )}
      {ranks.length > 1 && (
        <div className={list.field}>
          <p className={list.fieldLabel}>Role</p>
          <SegmentedControl
            label="Role"
            options={ranks.map((rank) => ({ value: rank, label: ROLES[rank] }))}
            value={draft?.kind === "rank" ? draft.rank : person.role}
            onValueChange={(next) => {
              const rank = ranks.find((item) => item === next);
              setDraft(!rank || rank === person.role ? null : { kind: "rank", rank });
            }}
          />
        </div>
      )}
      <Commit plan={plan} onDone={([done, action]) => onActed(done, action)} />
    </>
  );
}
