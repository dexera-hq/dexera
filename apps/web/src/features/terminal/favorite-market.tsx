"use client";

import { API_LIMITS, type InstrumentId } from "@dexera/api-client";
import { StarIcon } from "@hugeicons/core-free-icons";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { useToastStack } from "@/components/arc/toast-stack/toast-stack";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { Swap } from "@/components/swap/swap";
import { useOnScreen } from "@/lib/use-on-screen";
import { failureMessage, isRateLimited } from "@/lib/web-client";
import type { WatchlistState } from "./use-watchlists";
import { FAVORITES } from "./watchlists";
import styles from "./watchlists.module.css";

/**
 * One-click Favorites beside the market button. The star answers at once and goes back if the
 * save fails. The panel says why when it is on screen; otherwise a toast does.
 */
export function FavoriteMarket({
  state,
  panel,
  instrument,
  delisted,
}: {
  state: WatchlistState;
  /** The watchlist panel, which shows the same failure. */
  panel: RefObject<HTMLElement | null>;
  instrument: InstrumentId;
  delisted: boolean;
}) {
  const { toast, dismiss } = useToastStack();
  // What a save is about to make of one market, ahead of the server's answer.
  const [ahead, setAhead] = useState<{ instrument: InstrumentId; included: boolean } | null>(null);
  const panelShown = useOnScreen(panel);
  // As it is once a save has failed, rather than when the star was pressed.
  const shown = useRef(panelShown);
  shown.current = panelShown;
  const failed = useRef<string>(undefined);
  const favorites = state.document?.lists.find((list) => list.id === FAVORITES)?.instruments;
  const saved = favorites?.includes(instrument) ?? false;
  const included = ahead?.instrument === instrument ? ahead.included : saved;
  const full = (favorites?.length ?? 0) >= API_LIMITS.watchlist_markets;
  const { error, conflict, busy } = state;

  // Reloaded, from here or the panel: the toast has nothing left to do.
  useEffect(() => {
    if (error === null && failed.current) {
      dismiss(failed.current);
      failed.current = undefined;
    }
  }, [error, dismiss]);

  const toggle = async () => {
    if (busy) return;
    setAhead({ instrument, included: !saved });
    try {
      await state.toggle(FAVORITES, instrument);
    } catch (failure) {
      if (!shown.current) {
        failed.current = toast({
          type: "error",
          title: failureMessage(failure),
          duration: Number.POSITIVE_INFINITY,
          // After a limit there is nothing to reload: the star works again when it ends.
          ...(isRateLimited(failure)
            ? {}
            : { action: { label: "Reload", onClick: () => void state.reload() } }),
        });
      }
    } finally {
      setAhead(null);
    }
  };

  const off = !state.document || conflict || (!saved && (full || delisted));
  const help =
    conflict || (error && !state.document)
      ? "Reload your watchlists in the Watchlist tab first"
      : !saved && full
        ? `Favorites holds up to ${API_LIMITS.watchlist_markets} markets`
        : !saved && delisted
          ? "Delisted markets can't be added"
          : included
            ? "Remove from Favorites"
            : "Add to Favorites";

  return (
    <Tooltip content={help} side="bottom">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        focusableWhenDisabled
        className={styles.favorite}
        aria-label={included ? "Remove market from Favorites" : "Add market to Favorites"}
        aria-pressed={included}
        disabled={off}
        onClick={() => void toggle()}
      >
        <Swap id={included ? "saved" : "unsaved"}>
          <Icon icon={StarIcon} size={18} className={included ? styles.starred : undefined} />
        </Swap>
      </Button>
    </Tooltip>
  );
}
