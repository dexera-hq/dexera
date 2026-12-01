"use client";

import { API_LIMITS, type Watchlist } from "@dexera/api-client";
import { type ReactNode, useRef, useState } from "react";
import { Input } from "@/components/arc/input/input";
import { FormDialog, type OpenedDialog } from "@/components/form-dialog/form-dialog";
import { watchlistNameProblem } from "./watchlists";

/** What went wrong with a save, and what recovers: nothing can be saved until a reload. */
type Saving = {
  blocked: boolean;
  failure: string | null;
  failureAction: ReactNode;
};

/** Creates a list, which then opens. Twice the limit can be typed, so a long name is told so. */
export function CreateListDialog({
  lists,
  create,
  onCreated,
  ...opened
}: OpenedDialog &
  Saving & {
    lists: readonly Watchlist[];
    create: (name: string) => Promise<string>;
    onCreated: (id: string) => void;
  }) {
  const [name, setName] = useState("");
  return (
    <FormDialog
      {...opened}
      title="Create a list"
      submit="Create list"
      fieldOf={{}}
      validate={() => {
        const problem = watchlistNameProblem(name, lists);
        return problem ? { name: problem } : {};
      }}
      action={() => create(name)}
      onDone={onCreated}
    >
      {(errors) => (
        <Input
          label="List name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={API_LIMITS.watchlist_name_chars * 2}
          autoComplete="off"
          error={errors.name}
          autoFocus
        />
      )}
    </FormDialog>
  );
}

/** Confirms deleting a list, naming it and how many markets go with it. */
export function DeleteListDialog({
  list,
  remove,
  onRemoved,
  ...opened
}: OpenedDialog &
  Saving & {
    list: Watchlist;
    remove: (id: string) => Promise<unknown>;
    onRemoved: () => void;
  }) {
  // Kept while the dialog leaves, when another list is already on screen.
  const shown = useRef(list);
  if (opened.open) shown.current = list;
  const { id, name, instruments } = shown.current;
  const count = instruments.length;
  const markets = count === 0 ? "" : ` and its ${count} ${count === 1 ? "market" : "markets"}`;
  return (
    <FormDialog
      {...opened}
      title={`Delete “${name}”${markets}?`}
      submit="Delete list"
      destructive
      fieldOf={{}}
      validate={() => ({})}
      action={() => remove(id)}
      onDone={onRemoved}
    />
  );
}
