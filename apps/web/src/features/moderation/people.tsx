"use client";

import { API_LIMITS, type PlatformPerson, type PlatformRole } from "@dexera/api-client";
import { type FormEvent, useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { Select } from "@/components/arc/select/select";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { FormDialog, type OpenedDialog } from "@/components/form-dialog/form-dialog";
import { ROLE_NAMES, SUSPENSIONS } from "@/components/moderation/copy";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { useSubmission } from "@/components/submission/use-submission";
import { avatarSrc } from "@/lib/account";
import { leaveIfSignedOut } from "@/lib/login";
import { overLimit } from "@/lib/text";
import { formatMoment } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { actOn, fetchStaff, findPerson } from "./api";
import styles from "./moderation.module.css";

type Someone = { id: string; name: string };
type Ask =
  | { kind: "suspend"; person: Someone }
  | { kind: "role"; person: PlatformPerson; role: PlatformRole };

/** The staff, and one person at a time by their username. */
export function People() {
  const { state, reload } = useFetched(fetchStaff, "The staff could not load.");
  const [username, setUsername] = useState("");
  const [found, setFound] = useState<PlatformPerson | null>(null);
  const { pending, problems, limit, held, submit, reset } = useSubmission<"username">({
    unknown_person: "username",
  });
  const { toast } = useToastStack();
  const surface = useRef<HTMLDivElement>(null);
  const [ask, setAsk] = useState<{
    shown: Ask;
    open: boolean;
    key: number;
  } | null>(null);
  const open = (shown: Ask) =>
    setAsk((current) => ({ shown, open: true, key: (current?.key ?? 0) + 1 }));
  const search = (event: FormEvent) => {
    event.preventDefault();
    setFound(null);
    const name = username.trim();
    void submit(
      name ? {} : { username: "Enter a username." },
      () => findPerson(name),
      (person) => {
        setFound(person);
        reset();
      },
    );
  };
  const changed = (person: PlatformPerson, title: string, undo?: () => Promise<PlatformPerson>) => {
    setFound((current) => (current?.id === person.id ? person : current));
    reload();
    toast({
      type: "success",
      title,
      ...(undo
        ? {
            action: {
              label: "Undo",
              onClick: () => run(undo(), `Undone for ${person.name}`),
            },
          }
        : {}),
    });
  };
  const run = (action: Promise<PlatformPerson>, title: string) =>
    void action.then(
      (person) => changed(person, title),
      (error: unknown) => {
        if (!leaveIfSignedOut(error)) toast({ type: "error", title: failureMessage(error) });
      },
    );
  const row = (person: PlatformPerson) => (
    <PersonRow
      key={person.id}
      person={person}
      onSuspend={() => open({ kind: "suspend", person })}
      onEnd={() =>
        run(actOn(person.id, { action: "end_suspension" }), `${person.name} can chat again`)
      }
      onRole={(role) => open({ kind: "role", person, role })}
    />
  );
  const shown = ask?.shown;
  const opened = ask && {
    open: ask.open,
    onOpenChange: (next: boolean) => {
      if (!next) setAsk((current) => current && { ...current, open: false });
    },
    returnFocus: surface,
  };
  return (
    <div ref={surface} className={styles.section} tabIndex={-1}>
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
          <ul className={list.list} aria-label="Found">
            {row(found)}
          </ul>
        )}
      </div>
      <h3 className={styles.subtitle}>Staff</h3>
      <div className={styles.surface}>
        <FetchedView state={state} label="Loading the staff" onRetry={reload}>
          {({ people }) => (
            <ul className={list.list} aria-label="Staff">
              {people.map(row)}
            </ul>
          )}
        </FetchedView>
      </div>
      {ask && opened && shown?.kind === "suspend" && (
        <SuspendDialog
          key={ask.key}
          {...opened}
          person={shown.person}
          onSuspended={(person) =>
            changed(person, `${person.name} is suspended from chat`, () =>
              actOn(person.id, { action: "end_suspension" }),
            )
          }
        />
      )}
      {ask && opened && shown?.kind === "role" && (
        <RoleDialog
          key={ask.key}
          {...opened}
          person={shown.person}
          role={shown.role}
          onGiven={(person) => changed(person, `${person.name}: ${ROLE_NAMES[person.role]}`)}
        />
      )}
    </div>
  );
}

function PersonRow({
  person,
  onSuspend,
  onEnd,
  onRole,
}: {
  person: PlatformPerson;
  onSuspend: () => void;
  onEnd: () => void;
  onRole: (role: PlatformRole) => void;
}) {
  const roles = (["admin", "moderator", "member"] as const).filter((role) =>
    person.may_become.includes(role),
  );
  return (
    <li className={list.report}>
      <div className={list.row}>
        <Avatar name={person.name} {...avatarSrc(person.avatar)} />
        <div className={list.text}>
          <p className={list.name}>
            {person.name}
            {person.you && <span className={list.detail}>You</span>}
            {person.role !== "member" && <Badge size="sm">{ROLE_NAMES[person.role]}</Badge>}
            {person.suspended && (
              <Badge size="sm" tone="danger">
                Suspended
              </Badge>
            )}
          </p>
          {person.suspended && (
            <p className={list.detail}>
              {person.suspended_until_ms != null
                ? `Until ${formatMoment(person.suspended_until_ms)}`
                : "Without an end"}
            </p>
          )}
        </div>
      </div>
      {(person.may_suspend || roles.length > 0) && (
        <div className={list.buttons}>
          {person.may_suspend &&
            (person.suspended ? (
              <Button type="button" size="sm" variant="secondary" onClick={onEnd}>
                End suspension
              </Button>
            ) : (
              <Button type="button" size="sm" variant="secondary" onClick={onSuspend}>
                Suspend from chat
              </Button>
            ))}
          {roles.map((role) => (
            <Button key={role} type="button" size="sm" variant="ghost" onClick={() => onRole(role)}>
              {role === "member"
                ? `Remove as ${ROLE_NAMES[person.role].toLowerCase()}`
                : `Make ${ROLE_NAMES[role].toLowerCase()}`}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}

function ReasonInput({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}) {
  return (
    <Input
      label="Reason (optional)"
      description="Kept in the log."
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={API_LIMITS.reason_chars * 2}
      autoComplete="off"
      {...(error ? { error } : {})}
    />
  );
}

const reasonProblem = (reason: string) => {
  const problem = overLimit(reason, API_LIMITS.reason_chars);
  return problem ? { note: problem } : {};
};

/** Suspends someone from taking part in any room. */
export function SuspendDialog({
  person,
  onSuspended,
  ...opened
}: OpenedDialog & {
  person: Someone;
  onSuspended: (person: PlatformPerson) => void;
}) {
  const [days, setDays] = useState<string>(SUSPENSIONS[1].value);
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      {...opened}
      title={`Suspend ${person.name} from chat?`}
      description="They can still read, leave, report and block, and nothing else in any room, until it ends."
      submit="Suspend"
      destructive
      fieldOf={{}}
      validate={() => reasonProblem(reason)}
      action={() =>
        actOn(person.id, {
          action: "suspend",
          reason,
          ...(days === "none" ? {} : { days: Number(days) }),
        })
      }
      onDone={onSuspended}
    >
      {(errors) => (
        <>
          <Select label="For how long" options={SUSPENSIONS} value={days} onValueChange={setDays} />
          <ReasonInput value={reason} onChange={setReason} error={errors.note} />
        </>
      )}
    </FormDialog>
  );
}

const ROLE_MEANS: Record<PlatformRole, string> = {
  member: "They lose the Moderation page and every power it gives, at once.",
  moderator:
    "They can moderate every public room, handle reports and suspend people. They can't open private rooms.",
  admin:
    "They can do everything a moderator can, give and take roles, and see who opened reports. Other admins can't undo it.",
};

/** Gives someone a platform role. */
function RoleDialog({
  person,
  role,
  onGiven,
  ...opened
}: OpenedDialog & {
  person: PlatformPerson;
  role: PlatformRole;
  onGiven: (person: PlatformPerson) => void;
}) {
  const [reason, setReason] = useState("");
  const lower = ROLE_NAMES[role].toLowerCase();
  return (
    <FormDialog
      {...opened}
      title={
        role === "member"
          ? person.you
            ? "Give up your role?"
            : `Remove ${person.name}'s role?`
          : `Make ${person.name} ${role === "admin" ? "an" : "a"} ${lower}?`
      }
      description={
        person.you
          ? "You lose what it gives you at once, and need an admin to get it back."
          : ROLE_MEANS[role]
      }
      submit={role === "member" ? "Remove role" : `Make ${lower}`}
      destructive={role !== "moderator" || person.role === "admin"}
      fieldOf={{}}
      validate={() => reasonProblem(reason)}
      action={() => actOn(person.id, { action: "set_role", role, reason })}
      onDone={onGiven}
    >
      {(errors) => <ReasonInput value={reason} onChange={setReason} error={errors.note} />}
    </FormDialog>
  );
}
