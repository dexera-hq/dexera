"use client";

import type { PlatformPerson } from "@dexera/api-client";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { Icon } from "@/components/icon/icon";
import list from "@/components/moderation/moderation.module.css";
import { PersonRow } from "@/components/moderation/person";
import { useOutcome } from "@/components/outcome/use-outcome";
import { SubmissionNotice } from "@/components/submission/submission-notice";
import { useSubmission } from "@/components/submission/use-submission";
import { useFetched } from "@/lib/use-fetched";
import { useOpened } from "@/lib/use-opened";
import { fetchStaff, findPerson } from "./api";
import styles from "./moderation.module.css";
import { type Done, decidable, PersonDialog, PlatformStanding } from "./person-dialog";
import { StaffSample } from "./samples";

/** The staff, and one person at a time by their username. */
export function People() {
  const { state, reload } = useFetched(fetchStaff, "The staff could not load.");
  const [username, setUsername] = useState("");
  const [found, setFound] = useState<PlatformPerson | null>(null);
  const { pending, problems, limit, held, submit, reset } = useSubmission<"username">({
    unknown_person: "username",
  });
  const { done } = useOutcome();
  const { opened, show, close } = useOpened<PlatformPerson>();
  const surface = useRef<HTMLDivElement>(null);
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
    done(
      title,
      undo &&
        (async () => {
          const back = await undo();
          changed({ person: back, title: `Undone for ${back.name}` });
        }),
    );
  };
  const row = (person: PlatformPerson) => (
    <li key={person.id}>
      <PersonRow
        person={person}
        you={person.you}
        disabled={!decidable(person)}
        onOpen={() => show(person)}
      >
        <PlatformStanding person={person} />
      </PersonRow>
    </li>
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
        <SubmissionNotice limit={limit} problem={problems.form} />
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
      {opened && (
        <PersonDialog
          key={opened.key}
          open={opened.open}
          onOpenChange={(open) => {
            if (!open) close();
          }}
          returnFocus={surface}
          person={opened.shown}
          onDone={(result) => {
            close();
            changed(result);
          }}
        />
      )}
    </div>
  );
}
