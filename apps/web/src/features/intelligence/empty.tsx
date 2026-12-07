"use client";

import { NewsIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/icon/icon";
import styles from "./intelligence.module.css";

/** Where an empty view sits: in the feed's card, or on a surface of its own under a tab's tools. */
const PLACES = {
  feed: `${styles.feedState} ${styles.feedEmpty}`,
  panel: styles.panelEmpty,
} as const;

type Copy = { title: string; description: string };

/** What every view says of a day without a story. */
export const noStories = (isToday: boolean): Copy =>
  isToday
    ? { title: "No stories yet today", description: "New stories show up here within minutes." }
    : {
        title: "No stories on this day",
        description: "Pick another day to see what the news said.",
      };

/**
 * A view with nothing to show says so in the middle of the room below its tools, both ways, as the
 * Portfolio page does. `action` is the one way out, such as clearing a filter.
 */
export function NewsEmpty({
  place,
  title,
  description,
  action,
}: Copy & {
  place: keyof typeof PLACES;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className={PLACES[place]}>
      <EmptyState
        icon={<Icon icon={NewsIcon} size={24} />}
        title={title}
        description={description}
        action={
          action ? (
            <Button type="button" variant="secondary" size="sm" onClick={action.onClick}>
              {action.label}
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}
