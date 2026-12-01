"use client";

import type { PlatformPerson, PlatformRole } from "@dexera/api-client";
import {
  Clock01Icon,
  CrownIcon,
  UserBlock01Icon,
  UserIcon,
  UserShield01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { type ReactNode, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { TextMorph } from "@/components/arc/text-morph/text-morph";
import type { OpenedDialog } from "@/components/form-dialog/form-dialog";
import { Commit, type Plan } from "@/components/moderation/commit";
import { ROLE_NAMES } from "@/components/moderation/copy";
import list from "@/components/moderation/moderation.module.css";
import { SUSPENSION_STOPS } from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import {
  Hero,
  Points,
  RowButton,
  Rows,
  type Step,
  StepDialog,
  useSteps,
} from "@/components/steps/steps";
import { avatarSrc } from "@/lib/account";
import { DAY_MS, formatUntil } from "@/lib/time";
import { actOn } from "./api";

/** What was done to someone, for its toast. */
export type Done = { person: PlatformPerson; title: string; undo?: () => Promise<PlatformPerson> };

const ROLES = ["member", "moderator", "admin"] as const;

const ROLE_MARKS: Record<PlatformRole, IconSvgElement> = {
  member: UserIcon,
  moderator: UserShield01Icon,
  admin: CrownIcon,
};

const ROLE_LINES: Record<PlatformRole, string> = {
  member: "Takes part in chat, and no more",
  moderator: "Keeps public rooms in order",
  admin: "Moderates, and decides who else does",
};

const MODERATOR_CAN = [
  "Moderate every public room",
  "Decide reports, and suspend people from chat",
] as const;
const ADMIN_CAN = ["Give and take roles", "See who opened reports"] as const;

/** What a role can do. */
const CAN: Record<PlatformRole, readonly string[]> = {
  member: [],
  moderator: MODERATOR_CAN,
  admin: [...MODERATOR_CAN, ...ADMIN_CAN],
};

/** The roles someone could have, with the one they have. The only admin keeps it. */
export const rolesOf = (person: PlatformPerson, onlyAdmin: boolean) =>
  ROLES.filter((role) => role === person.role || (!onlyAdmin && person.may_become.includes(role)));

/** What someone is and how they stand, under their name. */
export function PlatformStanding({ person }: { person: PlatformPerson }) {
  return (
    <span className={list.badges}>
      {person.role !== "member" && <Badge size="sm">{ROLE_NAMES[person.role]}</Badge>}
      {person.suspended && (
        <Badge size="sm" tone="danger">
          {person.suspended_until_ms != null
            ? `Suspended until ${formatUntil(person.suspended_until_ms)}`
            : "Suspended without an end"}
        </Badge>
      )}
    </span>
  );
}

type At =
  | { kind: "profile" }
  | { kind: "standing" }
  | { kind: "roles" }
  | { kind: "role"; role: PlatformRole };

/** Someone on the platform: who they are, then one thing to change at a time. */
export function PersonDialog({
  person,
  onlyAdmin,
  onDone,
  ...opened
}: OpenedDialog & {
  person: PlatformPerson;
  onlyAdmin: boolean;
  onDone: (done: Done) => void;
}) {
  const { step: at, go, back, key, forward } = useSteps<At>({ kind: "profile" });
  const roles = rolesOf(person, onlyAdmin);
  const picture = <Avatar size="xl" name={person.name} {...avatarSrc(person.avatar)} aria-hidden />;
  const step = (): Step => {
    switch (at.kind) {
      case "profile":
        return {
          title: person.you ? "You" : "On Dexera",
          body: (
            <>
              <Hero
                picture={picture}
                mark={person.role === "member" ? undefined : ROLE_MARKS[person.role]}
                title={person.name}
              >
                <PlatformStanding person={person} />
              </Hero>
              <Rows label={`About ${person.name}`}>
                {person.may_suspend && (
                  <RowButton
                    icon={Clock01Icon}
                    title={person.suspended ? "Change or end the suspension" : "Suspend from chat"}
                    detail={person.suspended ? "They can only read" : "Taking part as usual"}
                    onClick={() => go({ kind: "standing" })}
                  />
                )}
                {roles.length > 1 && (
                  <RowButton
                    icon={UserShield01Icon}
                    title="Role"
                    detail={ROLE_LINES[person.role]}
                    value={ROLE_NAMES[person.role]}
                    onClick={() => go({ kind: "roles" })}
                  />
                )}
              </Rows>
            </>
          ),
        };
      case "standing":
        return {
          title: `Suspend ${person.name}?`,
          description: "Drag to choose. Nothing happens until you confirm.",
          body: <SuspensionStep person={person} picture={picture} onDone={onDone} />,
        };
      case "roles":
        return {
          title: "Which role?",
          body: (
            <Rows label="Role">
              {roles.map((role) => (
                <RowButton
                  key={role}
                  icon={ROLE_MARKS[role]}
                  title={ROLE_NAMES[role]}
                  detail={ROLE_LINES[role]}
                  current={role === person.role}
                  onClick={() => (role === person.role ? back?.() : go({ kind: "role", role }))}
                />
              ))}
            </Rows>
          ),
        };
      case "role":
        return {
          title:
            at.role === "member"
              ? person.you
                ? "Give up your role?"
                : "Take their role?"
              : `Make them ${at.role === "admin" ? "an admin" : "a moderator"}?`,
          body: <RoleStep person={person} role={at.role} picture={picture} onDone={onDone} />,
        };
    }
  };
  return <StepDialog {...opened} step={step()} stepKey={key} forward={forward} onBack={back} />;
}

type StepProps = {
  person: PlatformPerson;
  picture: ReactNode;
  onDone: (done: Done) => void;
};

function SuspensionStep({ person, picture, onDone }: StepProps) {
  const [current] = useState(() => {
    if (!person.suspended) return 0;
    if (person.suspended_until_ms == null) return SUSPENSION_STOPS.length - 1;
    const left = person.suspended_until_ms - Date.now();
    // What is left of a suspension sits at the shortest stop that covers it.
    const at = SUSPENSION_STOPS.findIndex(
      ({ days }) => days !== undefined && days * DAY_MS >= left,
    );
    return Math.max(1, at);
  });
  const [at, setAt] = useState(current);
  const stop = SUSPENSION_STOPS[at];
  const end = () => actOn(person.id, { action: "end_suspension" });
  const plan: Plan<Done> | null =
    !stop || at === current
      ? null
      : at === 0
        ? {
            key: "end",
            tone: "calm",
            hold: false,
            text: `${person.name} can take part in chat again, at once.`,
            label: "End suspension",
            done: "Ended",
            run: async () => ({ person: await end(), title: `${person.name} can chat again` }),
          }
        : {
            key: stop.key,
            tone: stop.tone,
            hold: true,
            icon: UserBlock01Icon,
            asks: "Reason",
            text: `${person.name} can still read, leave, report and block, and nothing else in any room, ${
              stop.days ? `for ${stop.name}` : "without an end"
            }.`,
            label: `Suspend ${person.name}`,
            done: "Suspended",
            run: async (reason) => ({
              person: await actOn(person.id, {
                action: "suspend",
                reason,
                ...(stop.days ? { days: stop.days } : {}),
              }),
              title: `${person.name} is suspended from chat`,
              undo: end,
            }),
          };
  return (
    <div className={list.stack}>
      <Hero
        picture={picture}
        tone={stop && stop.tone !== "calm" ? stop.tone : "neutral"}
        mark={at > 0 ? UserBlock01Icon : undefined}
      >
        <TextMorph as="p" className={list.readout ?? ""}>
          {stop?.name ?? ""}
        </TextMorph>
      </Hero>
      <StandingDial
        label="Suspended from chat"
        quiet
        stops={SUSPENSION_STOPS}
        value={at}
        onChange={setAt}
      />
      <Commit plan={plan} onDone={onDone} />
    </div>
  );
}

function RoleStep({ person, picture, onDone, role }: StepProps & { role: PlatformRole }) {
  const gains = CAN[role].filter((item) => !CAN[person.role].includes(item));
  const loses = CAN[person.role].filter((item) => !CAN[role].includes(item));
  const losing = loses.length > 0;
  return (
    <div className={list.stack}>
      <Hero
        picture={picture}
        mark={ROLE_MARKS[role]}
        tone={losing ? "warning" : "success"}
        title={person.name}
      >
        <p className={list.detail}>{losing ? "Will no longer" : "Will also be able to"}</p>
      </Hero>
      <Points items={losing ? loses : gains} lost={losing} />
      <Commit<Done>
        plan={{
          key: role,
          tone: losing || role === "admin" ? "warning" : "calm",
          icon: ROLE_MARKS[role],
          hold: role === "admin" || person.role === "admin",
          asks: "Reason",
          text: person.you
            ? "You lose it at once, and need an admin to get it back."
            : role === "admin"
              ? "Other admins can't undo it."
              : role === "moderator"
                ? "Private rooms stay closed to them."
                : "They lose the Moderation page at once.",
          label: role === "member" ? "Remove role" : `Make ${ROLE_NAMES[role].toLowerCase()}`,
          done: "Done",
          run: async (reason) => ({
            person: await actOn(person.id, { action: "set_role", role, reason }),
            title: `${person.name}: ${ROLE_NAMES[role]}`,
          }),
        }}
        onDone={onDone}
      />
    </div>
  );
}
