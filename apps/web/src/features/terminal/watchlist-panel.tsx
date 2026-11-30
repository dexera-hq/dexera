"use client";

import { API_LIMITS, type Instrument, type InstrumentId } from "@dexera/api-client";
import {
  Add01Icon,
  Delete02Icon,
  ListViewIcon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  StarIcon,
} from "@hugeicons/core-free-icons";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogTrigger } from "@/components/arc/dialog/dialog";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { ScrollArea } from "@/components/arc/scroll-area/scroll-area";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { Loading } from "@/components/loading/loading";
import { MarketSearchContent } from "@/components/market-search/market-search";
import { Rows } from "@/components/rows/rows";
import { SettingsFold } from "@/components/settings-list/settings-list";
import { focusFell } from "@/lib/focus";
import { findMarket, isDelisted, type MarketCatalog, marketName } from "@/lib/market-format";
import { matchesMedia, REDUCED_MOTION } from "@/lib/use-media";
import { useWatchlistPrices } from "./use-watchlist-prices";
import type { WatchlistState } from "./use-watchlists";
import { CreateListDialog, DeleteListDialog } from "./watchlist-dialogs";
import { MarketRow, WatchlistSample } from "./watchlist-rows";
import { ListName, ListSelector } from "./watchlist-selector";
import { FAVORITES } from "./watchlists";
import styles from "./watchlists.module.css";

/** A price older than this is shown as delayed. */
const STALE_MS = 60_000;

type Props = {
  ref: RefObject<HTMLDivElement | null>;
  state: WatchlistState;
  catalog: MarketCatalog;
  instrument: Instrument;
  onSelect: (id: InstrumentId) => void;
};

/** The Watchlist tool: one of the person's lists, its markets' prices, and the lists themselves. */
export function WatchlistPanel({ ref, state, catalog, instrument, onSelect }: Props) {
  const { document, busy, conflict, error } = state;
  const menuButton = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const selector = useRef<HTMLButtonElement>(null);
  const notices = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<string>(FAVORITES);
  const [searching, setSearching] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [form, setForm] = useState<"create" | "delete" | null>(null);
  // Each opening mounts the form afresh, so it starts empty.
  const [opening, setOpening] = useState(0);
  // What a menu item opens takes focus, instead of the menu's button. The name's field opens once
  // the menu has left, as an open menu keeps focus.
  const handedOver = useRef<"dialog" | "name" | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<InstrumentId | null>(null);
  const added = useRef<InstrumentId | null>(null);
  // Kept while a save settles, so the new name shows at once.
  const [naming, setNaming] = useState<string | null>(null);

  const current = document?.lists.find((item) => item.id === selected) ?? document?.lists[0];
  const markets = current?.instruments ?? [];
  const prices = useWatchlistPrices(ref, current);
  const quotes = new Map(prices.feed?.quotes.map((quote) => [quote.instrument, quote]));
  const blocked = conflict || !document;
  const full = markets.length >= API_LIMITS.watchlist_markets;
  const known = catalog.instruments.filter((item) => !markets.includes(item.id));

  // Reload leaves once it has worked, so its focus goes to the lists it brought back.
  useEffect(() => {
    if (error !== null || !notices.current?.contains(globalThis.document.activeElement)) return;
    selector.current?.focus();
  }, [error]);

  // Once the name's field has gone, unless focus has moved on.
  useEffect(() => {
    if (!renaming) return;
    return () => {
      if (focusFell()) menuButton.current?.focus();
    };
  }, [renaming]);

  const open = (next: "create" | "delete") => {
    handedOver.current = "dialog";
    setOpening((count) => count + 1);
    setForm(next);
  };

  const add = async (id: InstrumentId) => {
    if (!current || busy) return;
    setAdding(true);
    added.current = id;
    // What went wrong is told above the list.
    await state.toggle(current.id, id).catch(() => {});
    setAdding(false);
  };

  const remove = async (id: InstrumentId, button: HTMLElement) => {
    if (!current || busy) return;
    const place = markets.indexOf(id);
    const next = markets[place + 1] ?? markets[place - 1];
    setRemoving(id);
    try {
      await state.toggle(current.id, id);
      // The row leaves with the button, so focus goes to the next one's, or to adding another.
      if (button === button.ownerDocument.activeElement) {
        const target = next && removeButton(button.closest("ul"), next);
        (target || addButton.current)?.focus({ preventScroll: true });
      }
    } catch {
      // Told above the list.
    }
    setRemoving(null);
  };

  const rename = async (name: string) => {
    if (!current) return;
    setNaming(name);
    try {
      await state.rename(current.id, name);
    } finally {
      setNaming(null);
    }
  };

  const live = markets.filter((id) => findMarket(catalog, id) && !isDelisted(catalog, id));
  const missing = live.some((id) => !quotes.has(id));
  const stale = live.some((id) => {
    const quote = quotes.get(id);
    return quote && Date.now() - quote.time_ms > STALE_MS;
  });
  const delayed = prices.error !== null || stale;
  const none = live.every((id) => !quotes.has(id));
  const notice =
    live.length === 0
      ? null
      : prices.error !== null && none
        ? "Prices unavailable"
        : delayed
          ? "Delayed prices"
          : prices.current && missing
            ? "Some prices unavailable"
            : null;
  const simulated = markets.length > 0 && prices.feed?.source === "simulated";

  const addTip = full
    ? `This list holds up to ${API_LIMITS.watchlist_markets} markets. Remove one to add another.`
    : "Add market";
  const addOff = blocked || full || known.length === 0;
  const listsFull = (document?.lists.length ?? 0) >= API_LIMITS.watchlists;

  const reload = state.limited ? null : (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      loading={state.loading}
      onClick={() => void state.reload()}
    >
      Reload watchlists
    </Button>
  );

  return (
    <div className={styles.panel} ref={ref}>
      <SettingsFold open={error !== null}>
        <div className={styles.notice} ref={notices}>
          <Failure title={error}>{reload}</Failure>
        </div>
      </SettingsFold>
      <Loading
        fill
        className={styles.loading}
        loading={!document && error === null}
        label="Loading watchlists"
        sample={<WatchlistSample />}
      >
        {() =>
          document &&
          current && (
            <div className={styles.body}>
              <div className={styles.toolbar}>
                {renaming ? (
                  <ListName
                    list={current}
                    lists={document.lists}
                    onSave={rename}
                    onClose={() => setRenaming(false)}
                  />
                ) : (
                  <ListSelector
                    ref={selector}
                    lists={document.lists}
                    value={current.id}
                    name={naming ?? current.name}
                    onChange={setSelected}
                  />
                )}
                <div className={styles.toolbarActions}>
                  <Dialog open={searching} onOpenChange={setSearching}>
                    <DialogTrigger asChild>
                      <Tooltip content={addTip} side="bottom">
                        <Button
                          ref={addButton}
                          type="button"
                          variant="ghost"
                          size="sm"
                          className={styles.toolbarButton}
                          aria-label="Add market"
                          focusableWhenDisabled
                          disabled={addOff}
                          loading={adding}
                        >
                          <Icon icon={Add01Icon} />
                        </Button>
                      </Tooltip>
                    </DialogTrigger>
                    <MarketSearchContent
                      instruments={known}
                      onSelect={(id) => {
                        setSearching(false);
                        void add(id);
                      }}
                    />
                  </Dialog>
                  <DropdownMenu
                    label="More actions"
                    onCloseAutoFocus={(event) => {
                      if (handedOver.current) event.preventDefault();
                      if (handedOver.current === "name") setRenaming(true);
                      handedOver.current = null;
                    }}
                    trigger={
                      <Tooltip content="More actions" side="bottom">
                        <Button
                          ref={menuButton}
                          type="button"
                          variant="ghost"
                          size="sm"
                          className={styles.toolbarButton}
                          aria-label="More actions"
                        >
                          <Icon icon={MoreHorizontalIcon} />
                        </Button>
                      </Tooltip>
                    }
                    items={[
                      {
                        label: `Add ${marketName(instrument)}`,
                        icon: <Icon icon={Add01Icon} />,
                        disabled:
                          blocked ||
                          full ||
                          markets.includes(instrument.id) ||
                          isDelisted(catalog, instrument.id),
                        onSelect: () => void add(instrument.id),
                      },
                      {
                        label: listsFull
                          ? `New list (limit of ${API_LIMITS.watchlists})`
                          : "New list",
                        icon: <Icon icon={ListViewIcon} />,
                        separatorBefore: true,
                        disabled: blocked || listsFull,
                        onSelect: () => open("create"),
                      },
                      ...(current.id === FAVORITES
                        ? []
                        : [
                            {
                              label: "Rename list",
                              icon: <Icon icon={PencilEdit02Icon} />,
                              disabled: blocked,
                              onSelect: () => {
                                handedOver.current = "name";
                              },
                            },
                            {
                              label: "Delete list",
                              icon: <Icon icon={Delete02Icon} />,
                              destructive: true,
                              disabled: blocked,
                              onSelect: () => open("delete"),
                            },
                          ]),
                    ]}
                  />
                </div>
              </div>

              {/* As in Alerts, a list cross-fades with another, and with the empty state. */}
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={markets.length === 0 ? "empty" : current.id}
                  className={styles.content}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{
                    duration: motionTokens.duration.fast,
                    ease: [...motionTokens.ease.standard],
                  }}
                >
                  {markets.length === 0 ? (
                    <EmptyState
                      className={styles.empty}
                      icon={<Icon icon={StarIcon} />}
                      title="No markets in this list"
                      description="Markets you add show their price here."
                      action={
                        <Button
                          type="button"
                          size="sm"
                          disabled={addOff}
                          loading={adding}
                          onClick={() => setSearching(true)}
                        >
                          Add a market
                        </Button>
                      }
                    />
                  ) : (
                    <ScrollArea className={styles.list} focusable={false}>
                      <Rows label={`${current.name} markets`} items={markets} idOf={(id) => id}>
                        {(id, place) => (
                          <MarketRow
                            key={id}
                            id={id}
                            opening={place}
                            market={findMarket(catalog, id)}
                            delisted={isDelisted(catalog, id)}
                            quote={quotes.get(id)}
                            waiting={!prices.current && prices.error === null}
                            delayed={delayed}
                            charted={id === instrument.id}
                            list={current.name}
                            blocked={blocked}
                            removing={removing === id}
                            onOpen={onSelect}
                            onRemove={(button) => void remove(id, button)}
                            onArrived={(item) => {
                              if (added.current !== id) return;
                              added.current = null;
                              // A market added here joins the end, which may be out of view.
                              const view = item.closest("[data-radix-scroll-area-viewport]");
                              const calm = matchesMedia(REDUCED_MOTION);
                              view?.scrollTo({
                                top: view.scrollHeight,
                                behavior: calm ? "instant" : "smooth",
                              });
                            }}
                          />
                        )}
                      </Rows>
                    </ScrollArea>
                  )}
                </motion.div>
              </AnimatePresence>

              <footer className={styles.footer} role="status">
                {busy && <span className={styles.srOnly}>Saving watchlist</span>}
                {notice && (
                  <Badge tone="warning" size="sm">
                    {notice}
                  </Badge>
                )}
                {simulated && <Badge size="sm">Simulated prices</Badge>}
                {prices.error !== null && live.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={prices.retry}>
                    Retry prices
                  </Button>
                )}
              </footer>

              <CreateListDialog
                key={`create-${opening}`}
                open={form === "create"}
                onOpenChange={() => setForm(null)}
                returnFocus={menuButton}
                lists={document.lists}
                blocked={blocked}
                failure={error}
                failureAction={reload}
                create={state.create}
                onCreated={setSelected}
              />
              <DeleteListDialog
                key={`delete-${opening}`}
                open={form === "delete"}
                onOpenChange={() => setForm(null)}
                returnFocus={menuButton}
                list={current}
                blocked={blocked}
                failure={error}
                failureAction={reload}
                remove={state.remove}
                onRemoved={() => setSelected(FAVORITES)}
              />
            </div>
          )
        }
      </Loading>
    </div>
  );
}

/** The button that removes a market from the list. */
const removeButton = (rows: HTMLElement | null, id: InstrumentId) =>
  [...(rows?.querySelectorAll<HTMLElement>("[data-remove]") ?? [])].find(
    (button) => button.dataset.remove === id,
  );

/** Keeps its words while the notice folds away. */
function Failure({ title, children }: { title: string | null; children: ReactNode }) {
  const shown = useRef(title);
  if (title !== null) shown.current = title;
  return (
    <Alert tone="warning" title={shown.current ?? ""}>
      {children}
    </Alert>
  );
}
