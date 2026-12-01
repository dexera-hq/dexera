"use client";

import type { BlockedPerson } from "@dexera/api-client";
import { useState } from "react";
import { Button } from "@/components/arc/button/button";
import { FetchedView } from "@/components/fetched-view/fetched-view";
import { useOutcome } from "@/components/outcome/use-outcome";
import {
  SettingsBlock,
  SettingsEmpty,
  SettingsGroup,
  SettingsRow,
  SettingsRows,
} from "@/components/settings-list/settings-list";
import { setBlocked } from "@/lib/chat-api";
import { formatMoment } from "@/lib/time";
import { useFetched } from "@/lib/use-fetched";
import { fetchBlocks } from "./api";

/** The people whose chat messages are hidden, each to unblock. */
export function BlockedPeople() {
  const { state, reload, replace } = useFetched(fetchBlocks, "Blocked people could not load.");
  const { done, failed } = useOutcome();
  const [pending, setPending] = useState<string | null>(null);
  const unblock = async (person: BlockedPerson) => {
    setPending(person.id);
    try {
      await setBlocked(person.id, false);
      replace((list) => ({ people: list.people.filter((item) => item.id !== person.id) }));
      done(`You unblocked ${person.name}`, () => setBlocked(person.id, true).then(reload));
    } catch (error) {
      failed(error);
    } finally {
      setPending(null);
    }
  };
  return (
    <SettingsGroup title="Blocked people">
      <div>
        <FetchedView
          state={state}
          label="Loading blocked people"
          // Most people have blocked nobody, and that is one row.
          sample={<SettingsRow label="Filler for blocked people" />}
          problem={(alert) => <SettingsBlock>{alert}</SettingsBlock>}
          onRetry={reload}
        >
          {({ people }) =>
            people.length === 0 ? (
              <SettingsEmpty>Nobody is blocked</SettingsEmpty>
            ) : (
              <SettingsRows>
                {people.map((person) => (
                  <SettingsRow
                    key={person.id}
                    label={person.name}
                    hint={`Blocked ${formatMoment(person.since_ms)}`}
                  >
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={pending === person.id}
                      aria-label={`Unblock ${person.name}`}
                      onClick={() => void unblock(person)}
                    >
                      Unblock
                    </Button>
                  </SettingsRow>
                ))}
              </SettingsRows>
            )
          }
        </FetchedView>
      </div>
    </SettingsGroup>
  );
}
