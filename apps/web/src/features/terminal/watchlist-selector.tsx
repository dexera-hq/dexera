"use client";

import type { Watchlist } from "@dexera/api-client";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import type { RefObject } from "react";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { failureReason } from "@/components/cooldown/failure-reason";
import { Icon } from "@/components/icon/icon";
import { Roll } from "@/components/swap/swap";
import selector from "./selector.module.css";
import { watchlistNameProblem } from "./watchlists";
import styles from "./watchlists.module.css";

/** Names the list on screen and opens the others, drawn as the market's and the room's selectors. */
export function ListSelector({
  ref,
  lists,
  value,
  name,
  onChange,
}: {
  ref: RefObject<HTMLButtonElement | null>;
  lists: readonly Watchlist[];
  value: string;
  name: string;
  onChange: (id: string) => void;
}) {
  return (
    <DropdownMenu
      label="Watchlists"
      align="start"
      value={value}
      items={lists.map((list) => ({
        label: list.name,
        value: list.id,
        onSelect: () => onChange(list.id),
      }))}
      trigger={
        <button
          ref={ref}
          type="button"
          className={`${selector.selector} ${styles.selector}`}
          aria-label={`Watchlist: ${name}. Change watchlist`}
          title={name}
        >
          <span className={selector.label}>
            <Roll text={name} />
          </span>
          <Icon icon={ArrowDown01Icon} className={styles.chevron} />
        </button>
      }
    />
  );
}

/** The list's name being edited, where the selector stood. */
export function ListName({
  list,
  lists,
  onSave,
  onClose,
}: {
  list: Watchlist;
  lists: readonly Watchlist[];
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <InlineEdit
      className={styles.name}
      variant="body"
      label="List name"
      value={list.name}
      editing
      clickToEdit={false}
      onEditingChange={(open) => {
        if (!open) onClose();
      }}
      validate={(name) => watchlistNameProblem(name, lists, list.id)}
      onSave={onSave}
      failureReason={(error) => failureReason(error)}
    />
  );
}
