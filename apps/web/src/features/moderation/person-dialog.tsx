"use client";

import type { PlatformPerson, PlatformRole } from "@dexera/api-client";
import { Clock01Icon, UserBlock01Icon, UserShield01Icon } from "@hugeicons/core-free-icons";
import { type ReactNode, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import type { OpenedDialog } from "@/components/form-dialog/form-dialog";
import { Commit, type Plan } from "@/components/moderation/commit";
import list from "@/components/moderation/moderation.module.css";
import { Portrait } from "@/components/moderation/person";
import { PLATFORM_ROLES } from "@/components/moderation/roles";
import {
  SUSPENSION_STOPS,
  suspendedAt,
  suspending,
  suspensionStop,
} from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import { Hero, RowButton, Rows, type Step, StepDialog, useSteps } from "@/components/steps/steps";
import { SubmissionNotice } from "@/components/submission/submission-notice";
import { useSubmission } from "@/components/submission/use-submission";
import { keysOf } from "@/lib/records";
import { formatUntil } from "@/lib/time";
import { actOn } from "./api";

/** What was done to someone, for its toast. */
export type Done = { person: PlatformPerson; title: string; undo?: () => Promise<PlatformPerson> };

/** The roles someone could have, with the one they have. */
const rolesOf = (person: PlatformPerson) =>
  keysOf(PLATFORM_ROLES).filter((role) => role === person.role || person.may_become.includes(role));

/** Whether there is anything to decide about someone. */
export const decidable = (person: PlatformPerson) =>
  person.may_suspend || person.may_become.length > 0;

/** What someone is and how they stand, under their name. */
export function PlatformStanding({ person }: { person: PlatformPerson }) {
  return (
    <span className={list.badges}>
      {person.role !== "member" && <Badge size="sm">{PLATFORM_ROLES[person.role].name}</Badge>}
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
  onDone,
  ...opened
}: OpenedDialog & {
  person: PlatformPerson;
  onDone: (done: Done) => void;
}) {
  const { step: at, go, back, key, forward } = useSteps<At>({ kind: "profile" });
  const roles = rolesOf(person);
  const picture = <Portrait size="xl" person={person} />;
  const { problems, limit, submit } = useSubmission<never>();
  // Admins can't undo these; anything else is done at once, with Undo.
  const confirms = (role: PlatformRole) => role === "admin" || person.you;
  const setRole = async (role: PlatformRole): Promise<Done> => ({
    person: await actOn(person.id, { action: "set_role", role }),
    title: `${person.name}: ${PLATFORM_ROLES[role].name}`,
    undo: () => actOn(person.id, { action: "set_role", role: person.role }),
  });
  const step = (): Step => {
    switch (at.kind) {
      case "profile":
        return {
          title: "Profile",
          body: (
            <>
              <Hero
                picture={picture}
                mark={person.role === "member" ? undefined : PLATFORM_ROLES[person.role].icon}
                title={person.name}
              >
                <PlatformStanding person={person} />
              </Hero>
              <Rows label={`About ${person.name}`}>
                {person.may_suspend && (
                  <RowButton
                    icon={Clock01Icon}
                    title={person.suspended ? "Change or end suspension" : "Suspend from chat"}
                    onClick={() => go({ kind: "standing" })}
                  />
                )}
                {roles.length > 1 && (
                  <RowButton
                    icon={UserShield01Icon}
                    title="Role"
                    value={PLATFORM_ROLES[person.role].name}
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
          body: <SuspensionStep person={person} picture={picture} onDone={onDone} />,
        };
      case "roles":
        return {
          title: "Role",
          body: (
            <>
              <SubmissionNotice limit={limit} problem={problems.form} />
              <Rows label="Role">
                {roles.map((role) => (
                  <RowButton
                    key={role}
                    icon={PLATFORM_ROLES[role].icon}
                    title={PLATFORM_ROLES[role].name}
                    current={role === person.role}
                    leads={confirms(role)}
                    onClick={() => {
                      if (role === person.role) back?.();
                      else if (confirms(role)) go({ kind: "role", role });
                      else void submit({}, () => setRole(role), onDone);
                    }}
                  />
                ))}
              </Rows>
            </>
          ),
        };
      case "role":
        return {
          title: at.role === "admin" ? `Make ${person.name} an admin?` : "Give up your role?",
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
  const [current] = useState(() => suspendedAt(person, Date.now()));
  const [at, setAt] = useState(current);
  const stop = suspensionStop(at);
  const end = () => actOn(person.id, { action: "end_suspension" });
  const plan: Plan<Done> | null =
    at === current
      ? null
      : at === 0
        ? {
            key: "end",
            tone: "neutral",
            hold: false,
            label: "End suspension",
            done: "Ended",
            run: async () => ({ person: await end(), title: `${person.name} can chat again` }),
          }
        : {
            key: stop.key,
            tone: stop.tone,
            hold: true,
            icon: UserBlock01Icon,
            asks: true,
            label: `Suspend ${person.name}`,
            done: "Suspended",
            run: async (reason) => ({
              person: await actOn(person.id, suspending(stop, reason)),
              title: `${person.name} is suspended from chat`,
              undo: end,
            }),
          };
  return (
    <div className={list.stack}>
      <StandingDial
        label="Suspended from chat"
        picture={picture}
        mark={at > 0 ? UserBlock01Icon : undefined}
        stops={SUSPENSION_STOPS}
        value={at}
        onChange={setAt}
      />
      <Commit plan={plan} onDone={onDone} />
    </div>
  );
}

function RoleStep({ person, picture, onDone, role }: StepProps & { role: PlatformRole }) {
  const losing = role === "member" || (role === "moderator" && person.role === "admin");
  return (
    <div className={list.stack}>
      <Hero
        picture={picture}
        mark={PLATFORM_ROLES[role].icon}
        tone={losing ? "warning" : "success"}
        title={person.name}
      />
      <Commit<Done>
        plan={{
          key: role,
          tone: losing || role === "admin" ? "warning" : "neutral",
          icon: PLATFORM_ROLES[role].icon,
          hold: role === "admin" || person.role === "admin",
          text: person.you ? "Only an admin can give it back." : "Other admins can't undo it.",
          label:
            role === "member" ? "Remove role" : `Make ${PLATFORM_ROLES[role].name.toLowerCase()}`,
          done: "Done",
          run: async () => ({
            person: await actOn(person.id, { action: "set_role", role }),
            title: `${person.name}: ${PLATFORM_ROLES[role].name}`,
          }),
        }}
        onDone={onDone}
      />
    </div>
  );
}
