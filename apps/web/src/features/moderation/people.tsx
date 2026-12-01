"use client";

import type { PlatformPerson, PlatformRole } from "@dexera/api-client";
import {
  ArrowDown01Icon,
  Search01Icon,
  UserBlock01Icon,
  UserShield01Icon,
} from "@hugeicons/core-free-icons";
import { type FormEvent, useId, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { Icon } from "@/components/icon/icon";
import { Commit, type Plan, Unfold } from "@/components/moderation/commit";
import { ROLE_NAMES } from "@/components/moderation/copy";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { SUSPENSION_STOPS } from "@/components/moderation/standing";
import { StandingDial } from "@/components/moderation/standing-dial";
import { useSubmission } from "@/components/submission/use-submission";
import { avatarSrc } from "@/lib/account";
import { leaveIfSignedOut } from "@/lib/login";
import { DAY_MS, formatUntil } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { actOn, fetchStaff, findPerson } from "./api";
import styles from "./moderation.module.css";

/** What was done to someone, for its toast. */
type Done = { person: PlatformPerson; title: string; undo?: () => Promise<PlatformPerson> };

const ROLES = ["member", "moderator", "admin"] as const;

/** The staff, and one person at a time by their username. */
export function People() {
  const { state, reload } = useFetched(fetchStaff, "The staff could not load.");
  const [username, setUsername] = useState("");
  const [found, setFound] = useState<PlatformPerson | null>(null);
  const { pending, problems, limit, held, submit, reset } = useSubmission<"username">({
    unknown_person: "username",
  });
  const { toast } = useToastStack();
  const [opened, setOpened] = useState<string | null>(null);
  const search = (event: FormEvent) => {
    event.preventDefault();
    setFound(null);
    const name = username.trim();
    void submit(
      name ? {} : { username: "Enter a username." },
      () => findPerson(name),
      (person) => {
        setFound(person);
        setOpened(`found:${person.id}`);
        reset();
      },
    );
  };
  const changed = ({ person, title, undo }: Done) => {
    setFound((current) => (current?.id === person.id ? person : current));
    reload();
    toast({
      type: "success",
      title,
      ...(undo
        ? {
            action: {
              label: "Undo",
              onClick: () =>
                void undo().then(
                  (person) => changed({ person, title: `Undone for ${person.name}` }),
                  (error: unknown) => {
                    if (!leaveIfSignedOut(error))
                      toast({ type: "error", title: failureMessage(error) });
                  },
                ),
            },
          }
        : {}),
    });
  };
  const admins =
    state.kind === "ready" ? state.data.people.filter(({ role }) => role === "admin").length : 0;
  const row = (within: string) => (person: PlatformPerson) => {
    const key = `${within}:${person.id}`;
    return (
      <PersonRow
        key={person.id}
        person={person}
        onlyAdmin={person.role === "admin" && admins <= 1}
        open={opened === key}
        onToggle={() => setOpened((current) => (current === key ? null : key))}
        onDone={changed}
      />
    );
  };
  return (
    <div className={styles.section}>
      <div className={styles.surface}>
        <form className={`${styles.find} ${list.report}`} onSubmit={search} noValidate>
          <Input
            label="Find someone by username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            {...(problems.username ? { error: problems.username } : {})}
          />
          <Button type="submit" loading={pending} disabled={held} focusableWhenDisabled>
            <Icon icon={Search01Icon} />
            Find
          </Button>
        </form>
        <CooldownNotice {...limit} />
        {problems.form && (
          <p className={list.empty} role="alert">
            {problems.form}
          </p>
        )}
        {found && (
          <ul className={`${list.list} ${list.bleed}`} aria-label="Found">
            {row("found")(found)}
          </ul>
        )}
      </div>
      <h3 className={styles.subtitle}>Staff</h3>
      <div className={styles.surface}>
        <FetchedView state={state} label="Loading the staff" onRetry={reload}>
          {({ people }) => (
            <ul className={`${list.list} ${list.bleed}`} aria-label="Staff">
              {people.map(row("staff"))}
            </ul>
          )}
        </FetchedView>
      </div>
    </div>
  );
}

/** Someone's row, which opens into where they stand and what they are. */
function PersonRow({
  person,
  onlyAdmin,
  open,
  onToggle,
  onDone,
}: {
  person: PlatformPerson;
  /** Alone as an admin, they keep the role: the server refuses to lose the last one. */
  onlyAdmin: boolean;
  open: boolean;
  onToggle: () => void;
  onDone: (done: Done) => void;
}) {
  const panel = useId();
  const roles = ROLES.filter(
    (role) => role === person.role || (!onlyAdmin && person.may_become.includes(role)),
  );
  const decidable = person.may_suspend || roles.length > 1;
  return (
    <li>
      <button
        type="button"
        className={list.open}
        aria-expanded={decidable ? open : undefined}
        aria-controls={decidable && open ? panel : undefined}
        disabled={!decidable}
        data-chevron={open || undefined}
        onClick={onToggle}
      >
        <Avatar name={person.name} {...avatarSrc(person.avatar)} aria-hidden />
        <span className={list.text}>
          <span className={list.name}>
            {person.name}
            {person.you && <span className={list.detail}>You</span>}
          </span>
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
        </span>
        {decidable && <Icon icon={ArrowDown01Icon} className={styles.chevron} />}
      </button>
      <Unfold open={open && decidable}>
        <div id={panel} className={styles.personPanel}>
          <PersonControls person={person} roles={roles} onDone={onDone} />
        </div>
      </Unfold>
    </li>
  );
}

type Draft = { kind: "stop"; stop: number } | { kind: "role"; role: PlatformRole } | null;

function PersonControls({
  person,
  roles,
  onDone,
}: {
  person: PlatformPerson;
  roles: PlatformRole[];
  onDone: (done: Done) => void;
}) {
  const [draft, setDraft] = useState<Draft>(null);
  const left = (person.suspended_until_ms ?? 0) - Date.now();
  // What is left of a suspension sits at the shortest stop that covers it.
  const current = !person.suspended
    ? 0
    : person.suspended_until_ms == null
      ? SUSPENSION_STOPS.length - 1
      : Math.max(
          1,
          SUSPENSION_STOPS.findIndex(({ days }) => days !== undefined && days * DAY_MS >= left),
        );
  const end = () => actOn(person.id, { action: "end_suspension" });
  const stop = draft?.kind === "stop" ? SUSPENSION_STOPS[draft.stop] : undefined;
  const plan: Plan<Done> | null =
    stop && draft?.kind === "stop"
      ? draft.stop === 0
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
          }
      : draft?.kind === "role"
        ? {
            key: draft.role,
            tone: draft.role === "moderator" && person.role === "member" ? "calm" : "warning",
            icon: UserShield01Icon,
            hold: draft.role === "admin" || person.role === "admin",
            asks: "Reason",
            text: person.you
              ? "You lose what your role gives you at once, and need an admin to get it back."
              : ROLE_MEANS[draft.role],
            label:
              draft.role === "member"
                ? "Remove role"
                : `Make ${ROLE_NAMES[draft.role].toLowerCase()}`,
            done: "Done",
            run: async (reason) => ({
              person: await actOn(person.id, { action: "set_role", role: draft.role, reason }),
              title: `${person.name}: ${ROLE_NAMES[draft.role]}`,
            }),
          }
        : null;
  return (
    <>
      {roles.length > 1 && (
        <div className={styles.verdictRow}>
          <p className={list.fieldLabel}>Role</p>
          <SegmentedControl
            label={`Role of ${person.name}`}
            options={roles.map((role) => ({ value: role, label: ROLE_NAMES[role] }))}
            value={draft?.kind === "role" ? draft.role : person.role}
            onValueChange={(next) => {
              const role = roles.find((item) => item === next);
              setDraft(!role || role === person.role ? null : { kind: "role", role });
            }}
          />
        </div>
      )}
      {person.may_suspend && (
        <StandingDial
          label="Suspended from chat"
          stops={SUSPENSION_STOPS}
          value={draft?.kind === "stop" ? draft.stop : current}
          onChange={(next) => setDraft(next === current ? null : { kind: "stop", stop: next })}
        />
      )}
      <Commit
        plan={plan}
        onDone={(done) => {
          setDraft(null);
          onDone(done);
        }}
      />
    </>
  );
}

const ROLE_MEANS: Record<PlatformRole, string> = {
  member: "They lose the Moderation page and every power it gives, at once.",
  moderator:
    "They can moderate every public room, handle reports and suspend people. They can't open private rooms.",
  admin:
    "They can do everything a moderator can, give and take roles, and see who opened reports. Other admins can't undo it.",
};
