"use client";

import type { ChatRoom, RoomAction, RoomPerson, RoomRole } from "@dexera/api-client";
import {
  Clock01Icon,
  CrownIcon,
  Flag03Icon,
  RotateClockwiseIcon,
  UserBlock01Icon,
  UserIcon,
  UserRemove01Icon,
  UserShield01Icon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { TextMorph } from "@/components/arc/text-morph/text-morph";
import { Commit, type Plan } from "@/components/moderation/commit";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { type RoomStop, roomStops } from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import { Hero, Points, RowButton, Rows } from "@/components/steps/steps";
import { avatarSrc } from "@/lib/account";
import { formatUntil, MINUTE_MS } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchPerson, moderate } from "./api";
import type { Someone } from "./room-tools";

/** What was done to someone. */
export type Acted = [person: RoomPerson, action: RoomAction];

const ROLES: Record<RoomRole, string> = {
  member: "Member",
  moderator: "Moderator",
  owner: "Owner",
};
const ROLE_MARKS: Record<RoomRole, IconSvgElement | undefined> = {
  member: undefined,
  moderator: UserShield01Icon,
  owner: CrownIcon,
};

/** What a moderator can do, and a member cannot. */
const MODERATOR_CAN = [
  "Delete anyone's messages",
  "Time out, remove and ban members",
  "See reported messages and the log",
] as const;

/** What someone is and how they stand, under their name. */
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

export const portrait = (person: { name: string; avatar?: string | null | undefined }) => (
  <Avatar size="xl" name={person.name} {...avatarSrc(person.avatar)} aria-hidden />
);

/** What the first step of a person offers. Each of them is a step of its own. */
export type PersonChoice = "standing" | "role" | "transfer" | "report" | "block";

/** Someone in the room: who they are, how they stand, and what can be done about it. */
export function Profile({
  room,
  person: { id, name },
  blocked,
  onChoose,
}: {
  room: ChatRoom;
  person: Someone;
  blocked: boolean;
  onChoose: (choice: PersonChoice, person: RoomPerson) => void;
}) {
  const { state, reload } = useFetched(
    (signal) => fetchPerson(room.id, id, signal),
    "They could not load.",
  );
  return (
    <FetchedView state={state} label={`Loading ${name}`} onRetry={reload}>
      {(person) => {
        const { stops, current } = roomStops(person, Date.now());
        const may = (action: RoomAction) => person.actions.includes(action);
        const promotes = may("make_moderator");
        return (
          <div className={list.stack}>
            <Hero picture={portrait(person)} mark={ROLE_MARKS[person.role]} title={person.name}>
              <Standing person={person} />
            </Hero>
            {(stops.length > 1 || promotes || may("unmake_moderator") || may("transfer")) && (
              <Rows label="In this room">
                {stops.length > 1 && (
                  <RowButton
                    icon={Clock01Icon}
                    title={
                      stops[current]?.key === "clear"
                        ? may("remove") || may("ban")
                          ? "Time out, remove or ban"
                          : "Time out"
                        : "Change or lift it"
                    }
                    detail={
                      stops[current]?.key === "clear"
                        ? "Taking part as usual"
                        : person.shut_out
                          ? "They can't come in"
                          : "They can only read"
                    }
                    onClick={() => onChoose("standing", person)}
                  />
                )}
                {(promotes || may("unmake_moderator")) && (
                  <RowButton
                    icon={UserShield01Icon}
                    title={promotes ? "Make them a moderator" : "Remove as moderator"}
                    detail={promotes ? "They help you run the room" : "They stay as a member"}
                    onClick={() => onChoose("role", person)}
                  />
                )}
                {may("transfer") && (
                  <RowButton
                    icon={CrownIcon}
                    title="Give them the room"
                    detail="They become its owner, in your place"
                    onClick={() => onChoose("transfer", person)}
                  />
                )}
              </Rows>
            )}
            {!person.you && (
              <Rows label="For you">
                <RowButton
                  icon={ViewOffSlashIcon}
                  title={blocked ? "Unblock" : "Block"}
                  detail={blocked ? "See what they write again" : "Stop seeing what they write"}
                  leads={false}
                  onClick={() => onChoose("block", person)}
                />
                <RowButton
                  icon={Flag03Icon}
                  title="Report to Dexera"
                  tone="danger"
                  onClick={() => onChoose("report", person)}
                />
              </Rows>
            )}
          </div>
        );
      }}
    </FetchedView>
  );
}

const act =
  (room: ChatRoom, person: RoomPerson, action: RoomAction, minutes?: number) =>
  async (reason: string): Promise<Acted> => [
    await moderate(room.id, person.id, { action, reason, ...(minutes ? { minutes } : {}) }),
    action,
  ];

/** What moving someone to a stop of the dial means. */
function standingPlan(room: ChatRoom, person: RoomPerson, stop: RoomStop): Plan<Acted> {
  const { name } = person;
  const base = {
    key: stop.key,
    tone: stop.tone,
    hold: false,
    asks: "Reason",
    run: act(room, person, stop.action, stop.minutes),
  } as const;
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

const STANDING_MARKS: Partial<Record<RoomAction, IconSvgElement>> = {
  time_out: Clock01Icon,
  remove: UserRemove01Icon,
  ban: UserBlock01Icon,
  readmit: RotateClockwiseIcon,
  end_time_out: RotateClockwiseIcon,
};

/** Where they stand, as a dial. The picture wears what it would do. */
export function StandingStep({
  room,
  person,
  onActed,
}: {
  room: ChatRoom;
  person: RoomPerson;
  onActed: (acted: Acted) => void;
}) {
  const [{ stops, current }] = useState(() => roomStops(person, Date.now()));
  const [at, setAt] = useState(current);
  const stop = stops[at];
  const tone = stop && stop.tone !== "calm" ? stop.tone : "neutral";
  return (
    <div className={list.stack}>
      <Hero
        picture={portrait(person)}
        tone={tone}
        mark={
          stop && (tone !== "neutral" || at !== current) ? STANDING_MARKS[stop.action] : undefined
        }
      >
        <TextMorph as="p" className={list.readout ?? ""}>
          {stop?.name ?? ""}
        </TextMorph>
      </Hero>
      <StandingDial label="Standing" quiet stops={stops} value={at} onChange={setAt} />
      <Commit
        plan={stop && at !== current ? standingPlan(room, person, stop) : null}
        onDone={onActed}
      />
    </div>
  );
}

/** Making someone a moderator, or no longer: what they gain or lose. */
export function RoleStep({
  room,
  person,
  onActed,
}: {
  room: ChatRoom;
  person: RoomPerson;
  onActed: (acted: Acted) => void;
}) {
  const promotes = person.actions.includes("make_moderator");
  const action = promotes ? "make_moderator" : "unmake_moderator";
  return (
    <div className={list.stack}>
      <Hero
        picture={portrait(person)}
        mark={promotes ? UserShield01Icon : UserIcon}
        tone={promotes ? "success" : "warning"}
      >
        <p className={list.detail}>
          {promotes ? `${person.name} will be able to` : `${person.name} will no longer`}
        </p>
      </Hero>
      <Points items={MODERATOR_CAN} lost={!promotes} />
      <Commit<Acted>
        plan={{
          key: action,
          tone: promotes ? "calm" : "warning",
          hold: false,
          asks: "Reason",
          text: promotes
            ? "Only you, or Dexera staff in a public room, can take it back."
            : "They stay in the room as a member.",
          label: promotes ? "Make moderator" : "Remove as moderator",
          done: "Done",
          run: act(room, person, action),
        }}
        onDone={onActed}
      />
    </div>
  );
}

/** Giving the room away. */
export function TransferStep({
  room,
  person,
  onActed,
}: {
  room: ChatRoom;
  person: RoomPerson;
  onActed: (acted: Acted) => void;
}) {
  return (
    <div className={list.stack}>
      <Hero picture={portrait(person)} mark={CrownIcon} tone="warning" title={person.name} />
      <Points
        items={["They choose the moderators", "They can delete the room", "You stay, as a member"]}
      />
      <Commit<Acted>
        plan={{
          key: "transfer",
          tone: "warning",
          hold: true,
          icon: CrownIcon,
          asks: "Reason",
          text: `Only ${person.name} can give it back.`,
          label: "Give the room",
          done: "Given",
          run: act(room, person, "transfer"),
        }}
        onDone={onActed}
      />
    </div>
  );
}
