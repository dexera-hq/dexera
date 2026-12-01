"use client";

import type { PlatformPerson } from "@dexera/api-client";
import { ArrowRight01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { type FormEvent, useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { Icon } from "@/components/icon/icon";
import { FetchedView } from "@/components/moderation/fetched-view";
import list from "@/components/moderation/moderation.module.css";
import { useSubmission } from "@/components/submission/use-submission";
import { avatarSrc } from "@/lib/account";
import { leaveIfSignedOut } from "@/lib/login";
import { useFetched } from "@/lib/use-fetched";
import { failureMessage } from "@/lib/web-client";
import { fetchStaff, findPerson } from "./api";
import styles from "./moderation.module.css";
import { type Done, PersonDialog, PlatformStanding, rolesOf } from "./person-dialog";
import { StaffSample } from "./samples";

/** The staff, and one person at a time by their username. */
export function People() {
  const { state, reload } = useFetched(fetchStaff, "The staff could not load.");
  const [username, setUsername] = useState("");
  const [found, setFound] = useState<PlatformPerson | null>(null);
  const { pending, problems, limit, held, submit, reset } = useSubmission<"username">({
    unknown_person: "username",
  });
  const { toast } = useToastStack();
  // Each opening mounts its dialog afresh; the last one stays while it fades out.
  const [shown, setShown] = useState<{ person: PlatformPerson; open: boolean; key: number } | null>(
    null,
  );
  const surface = useRef<HTMLDivElement>(null);
  const close = () => setShown((current) => current && { ...current, open: false });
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
        if (decidable(person)) show(person);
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
  const onlyAdmin = ({ role }: PlatformPerson) => role === "admin" && admins <= 1;
  const decidable = (person: PlatformPerson) =>
    person.may_suspend || rolesOf(person, onlyAdmin(person)).length > 1;
  const show = (person: PlatformPerson) =>
    setShown((current) => ({ person, open: true, key: (current?.key ?? 0) + 1 }));
  const row = (person: PlatformPerson) => (
    <PersonRow
      key={person.id}
      person={person}
      decidable={decidable(person)}
      onOpen={() => show(person)}
    />
  );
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
            {row(found)}
          </ul>
        )}
      </div>
      <h3 className={styles.subtitle}>Staff</h3>
      <div className={styles.surface}>
        <FetchedView
          state={state}
          label="Loading the staff"
          sample={<StaffSample />}
          onRetry={reload}
        >
          {({ people }) => (
            <ul className={`${list.list} ${list.bleed}`} aria-label="Staff">
              {people.map(row)}
            </ul>
          )}
        </FetchedView>
      </div>
      {shown && (
        <PersonDialog
          key={shown.key}
          open={shown.open}
          onOpenChange={(open) => {
            if (!open) close();
          }}
          returnFocus={surface}
          person={shown.person}
          onlyAdmin={onlyAdmin(shown.person)}
          onDone={(done) => {
            close();
            changed(done);
          }}
        />
      )}
    </div>
  );
}

/** Someone's row, which opens who they are. */
function PersonRow({
  person,
  decidable,
  onOpen,
}: {
  person: PlatformPerson;
  decidable: boolean;
  onOpen: () => void;
}) {
  return (
    <li>
      <button type="button" className={list.open} disabled={!decidable} onClick={onOpen}>
        <Avatar name={person.name} {...avatarSrc(person.avatar)} aria-hidden />
        <span className={list.text}>
          <span className={list.name}>
            {person.name}
            {person.you && <span className={list.detail}>You</span>}
          </span>
          <PlatformStanding person={person} />
        </span>
        {decidable && <Icon icon={ArrowRight01Icon} />}
      </button>
    </li>
  );
}
