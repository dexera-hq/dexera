"use client";

import type { ChatRoom, RoomAction, RoomActionRequest, RoomPerson } from "@dexera/api-client";
import {
  Clock01Icon,
  CrownIcon,
  Flag03Icon,
  RotateClockwiseIcon,
  UserBlock01Icon,
  UserRemove01Icon,
  UserShield01Icon,
  ViewOffSlashIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Commit, type Plan } from "@/components/moderation/commit";
import list from "@/components/moderation/moderation.module.css";
import { Portrait, type Someone } from "@/components/moderation/person";
import { ROOM_ROLES } from "@/components/moderation/roles";
import { type RoomStop, roomStops } from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import { HeroSample, RowsSample } from "@/components/steps/samples";
import { Hero, RowButton, Rows } from "@/components/steps/steps";
import { SubmissionNotice } from "@/components/submission/submission-notice";
import { useSubmission } from "@/components/submission/use-submission";
import { formatUntil } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchPerson, moderate } from "./api";

/** What was done to someone. */
export type Acted = [person: RoomPerson, action: RoomAction];

/** What someone is and how they stand, under their name. */
export function Standing({ person }: { person: RoomPerson }) {
  return (
    <span className={list.badges}>
      {person.role !== "member" && <Badge size="sm">{ROOM_ROLES[person.role].name}</Badge>}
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

/** What the first step of a person offers. Each of them is a step of its own. */
export type PersonChoice = "standing" | "transfer" | "report" | "block";

function ProfileSample({ moderates }: { moderates: boolean }) {
  return (
    <div className={list.stack}>
      <HeroSample />
      {moderates && <RowsSample titles={["Filler standing", "Filler role"]} />}
      <RowsSample titles={["Filler", "Filler for a report"]} />
    </div>
  );
}

/** Someone in the room, and what can be done about them. A role is changed at once, with Undo. */
export function Profile({
  room,
  person: { id, name },
  blocked,
  onActed,
  onChoose,
}: {
  room: ChatRoom;
  person: Someone;
  blocked: boolean;
  onActed: (acted: Acted) => void;
  onChoose: (choice: PersonChoice, person: RoomPerson) => void;
}) {
  const { state, reload } = useFetched(
    (signal) => fetchPerson(room.id, id, signal),
    "They could not load.",
  );
  const { problems, limit, submit } = useSubmission<never>();
  return (
    <FetchedView
      state={state}
      label={`Loading ${name}`}
      sample={<ProfileSample moderates={room.moderates} />}
      onRetry={reload}
    >
      {(person) => {
        const { stops, current } = roomStops(person, Date.now());
        const may = (action: RoomAction) => person.actions.includes(action);
        const promotes = may("make_moderator");
        return (
          <div className={list.stack}>
            <Hero
              picture={<Portrait size="xl" person={person} />}
              mark={person.role === "member" ? undefined : ROOM_ROLES[person.role].icon}
              title={person.name}
            >
              <Standing person={person} />
            </Hero>
            {(stops.length > 1 || promotes || may("unmake_moderator") || may("transfer")) && (
              <Rows label="In this room">
                {stops.length > 1 && (
                  <RowButton
                    icon={Clock01Icon}
                    title={
                      stops[current]?.key !== "clear"
                        ? "Change or lift"
                        : may("remove") || may("ban")
                          ? "Time out, remove or ban"
                          : "Time out"
                    }
                    onClick={() => onChoose("standing", person)}
                  />
                )}
                {(promotes || may("unmake_moderator")) && (
                  <RowButton
                    icon={UserShield01Icon}
                    title={promotes ? "Make moderator" : "Remove as moderator"}
                    leads={false}
                    onClick={() =>
                      void submit(
                        {},
                        () =>
                          act(room, person, {
                            action: promotes ? "make_moderator" : "unmake_moderator",
                          }),
                        onActed,
                      )
                    }
                  />
                )}
                {may("transfer") && (
                  <RowButton
                    icon={CrownIcon}
                    title="Transfer ownership"
                    onClick={() => onChoose("transfer", person)}
                  />
                )}
              </Rows>
            )}
            <SubmissionNotice limit={limit} problem={problems.form} />
            {!person.you && (
              <Rows label="For you">
                <RowButton
                  icon={ViewOffSlashIcon}
                  title={blocked ? "Unblock" : "Block"}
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

const act = async (
  room: ChatRoom,
  person: RoomPerson,
  request: RoomActionRequest,
): Promise<Acted> => [await moderate(room.id, person.id, request), request.action];

/** What moving someone to a stop of the dial does. */
function standingPlan(room: ChatRoom, person: RoomPerson, stop: RoomStop): Plan<Acted> {
  const base = {
    key: stop.key,
    tone: stop.tone,
    hold: false,
    run: (reason: string) => act(room, person, stop.request(reason)),
  } as const;
  switch (stop.action) {
    case "time_out":
      return {
        ...base,
        asks: true,
        label: `Time out for ${stop.name}`,
        done: "Timed out",
      };
    case "remove":
      return {
        ...base,
        hold: true,
        icon: UserRemove01Icon,
        asks: true,
        text: "They can't come back until let in.",
        label: "Remove from room",
        done: "Removed",
      };
    case "ban":
      return {
        ...base,
        hold: true,
        icon: UserBlock01Icon,
        asks: true,
        label: "Ban from room",
        done: "Banned",
      };
    default:
      return {
        ...base,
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
  return (
    <div className={list.stack}>
      <StandingDial
        label="Standing"
        picture={<Portrait size="xl" person={person} />}
        mark={
          stop && (stop.tone !== "neutral" || at !== current)
            ? STANDING_MARKS[stop.action]
            : undefined
        }
        stops={stops}
        value={at}
        onChange={setAt}
      />
      <Commit
        plan={stop && at !== current ? standingPlan(room, person, stop) : null}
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
      <Hero
        picture={<Portrait size="xl" person={person} />}
        mark={CrownIcon}
        tone="warning"
        title={person.name}
      />
      <Commit<Acted>
        plan={{
          key: "transfer",
          tone: "warning",
          hold: true,
          icon: CrownIcon,
          text: `Only ${person.name} can give it back.`,
          label: "Transfer ownership",
          done: "Transferred",
          run: () => act(room, person, { action: "transfer" }),
        }}
        onDone={onActed}
      />
    </div>
  );
}
