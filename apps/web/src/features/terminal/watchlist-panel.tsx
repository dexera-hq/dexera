"use client";

import { API_LIMITS, type Instrument, type InstrumentId } from "@dexera/api-client";
import { Add01Icon, Cancel01Icon, StarIcon } from "@hugeicons/core-free-icons";
import { type FormEvent, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/arc/dialog/dialog";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { Input } from "@/components/arc/input/input";
import { ScrollArea } from "@/components/arc/scroll-area/scroll-area";
import { Select } from "@/components/arc/select/select";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { Icon } from "@/components/icon/icon";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { MarketSearchContent } from "@/components/market-search/market-search";
import { focusOnClose } from "@/lib/focus";
import {
  findMarket,
  formatChange,
  formatPrice,
  isDelisted,
  type MarketCatalog,
  marketBase,
  marketTitle,
  priceDecimals,
} from "@/lib/market-format";
import { useWatchlistPrices } from "./use-watchlist-prices";
import type { WatchlistState } from "./use-watchlists";
import { FAVORITES, watchlistNameProblem } from "./watchlists";
import styles from "./watchlists.module.css";

type Props = {
  state: WatchlistState;
  catalog: MarketCatalog;
  instrument: Instrument;
  onSelect: (id: InstrumentId) => void;
};

export function WatchlistPanel({ state, catalog, instrument, onSelect }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const newListButton = useRef<HTMLButtonElement>(null);
  const [selected, setSelected] = useState<string>(FAVORITES);
  const [search, setSearch] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [draft, setDraft] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const document = state.document;
  const list = document?.lists.find((item) => item.id === selected) ?? document?.lists[0];
  const prices = useWatchlistPrices(root, list);
  const disabled = state.busy || state.conflict || !document;
  const full = (list?.instruments.length ?? 0) >= API_LIMITS.watchlist_markets;
  const currentIncluded = list?.instruments.includes(instrument.id) ?? false;
  const known = catalog.instruments.filter((item) => !list?.instruments.includes(item.id));
  const quoteMap = new Map(prices.feed?.quotes.map((quote) => [quote.instrument, quote]));
  const run = (action: Promise<unknown>) => {
    void action.catch(() => {});
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const problem = watchlistNameProblem(draft, document?.lists ?? []);
    setNameError(problem);
    if (problem || disabled) return;
    try {
      const id = await state.create(draft);
      setSelected(id);
      setCreating(false);
    } catch (error) {
      setNameError(
        error instanceof Error ? error.message : "Could not create the list. Try again.",
      );
    }
  };

  const rows = (list?.instruments ?? []).map((id) => {
    const market = findMarket(catalog, id);
    const quote = quoteMap.get(id);
    return { id, market, last: quote?.last ?? null, quote };
  });
  const missing = rows.some((row) => !row.quote && !isDelisted(catalog, row.id));
  const delayed =
    Boolean(prices.error) ||
    rows.some((row) => row.quote && Date.now() - row.quote.time_ms > 60_000);

  return (
    <div className={styles.panel} ref={root} aria-label="Watchlists">
      {state.error && (
        <Alert tone="warning" title={state.error}>
          <Button
            variant="secondary"
            size="sm"
            loading={state.loading}
            onClick={() => void state.reload()}
          >
            Reload watchlists
          </Button>
        </Alert>
      )}
      {!document ? (
        state.loading ? (
          <div aria-busy="true">
            <Skeleton lines={5} label="Loading watchlists" />
          </div>
        ) : null
      ) : (
        <>
          <div className={styles.selector}>
            <Select
              label="Watchlist"
              value={list?.id}
              options={document.lists.map((item) => ({ value: item.id, label: item.name }))}
              onValueChange={setSelected}
              disabled={state.busy}
            />
            <Dialog
              open={creating}
              onOpenChange={(value) => {
                setCreating(value);
                if (value) {
                  setDraft("");
                  setNameError(null);
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  ref={newListButton}
                  variant="secondary"
                  size="sm"
                  focusableWhenDisabled
                  disabled={disabled || document.lists.length >= API_LIMITS.watchlists}
                >
                  New list
                </Button>
              </DialogTrigger>
              <DialogContent title="Create watchlist">
                <form className={styles.form} onSubmit={(event) => void create(event)} noValidate>
                  <Input
                    label="List name"
                    value={draft}
                    maxLength={API_LIMITS.watchlist_name_chars * 2}
                    autoFocus
                    autoComplete="off"
                    error={nameError ?? undefined}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                  {state.conflict && (
                    <Alert tone="warning" title="Reload your watchlists before trying again." />
                  )}
                  <Button type="submit" loading={state.busy} disabled={state.conflict}>
                    Create list
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>
          {document.lists.length >= API_LIMITS.watchlists && (
            <p className={styles.caption}>
              All {API_LIMITS.watchlists} lists are in use. Delete a custom list to create another.
            </p>
          )}
          {list && (
            <>
              <div className={styles.heading}>
                {list.id === FAVORITES ? (
                  <h2 title={list.name}>{list.name}</h2>
                ) : (
                  <InlineEdit
                    key={list.id}
                    value={list.name}
                    label="Watchlist name"
                    as="h2"
                    validate={(value) => watchlistNameProblem(value, document.lists, list.id)}
                    onSave={(value) => state.rename(list.id, value)}
                    failureReason={(error) =>
                      error instanceof Error ? error.message : "Try again."
                    }
                  />
                )}
                {list.id !== FAVORITES && (
                  <Dialog open={deleting} onOpenChange={setDeleting}>
                    <DialogTrigger asChild>
                      <Button variant="ghost" size="sm" disabled={disabled}>
                        Delete list
                      </Button>
                    </DialogTrigger>
                    <DialogContent
                      title="Delete watchlist"
                      description={`Remove “${list.name}” and its ${list.instruments.length} saved markets?`}
                      onCloseAutoFocus={(event) => focusOnClose(event, newListButton.current)}
                    >
                      {state.conflict && (
                        <Alert tone="warning" title="Reload your watchlists before trying again." />
                      )}
                      <div className={styles.actions}>
                        <Button variant="secondary" onClick={() => setDeleting(false)}>
                          Keep list
                        </Button>
                        <Button
                          variant="danger"
                          loading={state.busy}
                          disabled={state.conflict}
                          onClick={() =>
                            run(
                              state.remove(list.id).then(() => {
                                setDeleting(false);
                                setSelected(FAVORITES);
                              }),
                            )
                          }
                        >
                          Delete watchlist
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                )}
              </div>
              <div className={styles.actions}>
                <Dialog open={search} onOpenChange={setSearch}>
                  <DialogTrigger asChild>
                    <Button
                      variant="primary"
                      size="sm"
                      focusableWhenDisabled
                      disabled={disabled || full || known.length === 0}
                    >
                      <Icon icon={Add01Icon} size={16} /> Add market
                    </Button>
                  </DialogTrigger>
                  <MarketSearchContent
                    instruments={known}
                    onSelect={(id) => {
                      setSearch(false);
                      run(state.toggle(list.id, id));
                    }}
                  />
                </Dialog>
                <Button
                  variant="ghost"
                  size="sm"
                  focusableWhenDisabled
                  disabled={
                    disabled || currentIncluded || full || isDelisted(catalog, instrument.id)
                  }
                  onClick={() => run(state.toggle(list.id, instrument.id))}
                >
                  Add current market
                </Button>
              </div>
              <p className={styles.caption} role="status">
                {state.busy
                  ? "Saving watchlist…"
                  : `${list.instruments.length} of ${API_LIMITS.watchlist_markets} markets`}
                {full ? ". Remove a market to add another." : ""}
              </p>
              {prices.error && (
                <Alert
                  tone="warning"
                  title="Prices could not refresh. Saved markets are still available."
                >
                  <Button variant="secondary" size="sm" onClick={prices.retry}>
                    Retry prices
                  </Button>
                </Alert>
              )}
              {!rows.length ? (
                <EmptyState
                  title="No markets in this list"
                  description="Add a market to follow its price and open its chart."
                />
              ) : (
                <>
                  <p className={styles.caption} role="status">
                    {delayed
                      ? "Delayed prices"
                      : !prices.feed
                        ? "Loading prices…"
                        : missing
                          ? "Some prices are unavailable"
                          : prices.feed.source === "simulated"
                            ? "Simulated prices · Refreshes every 5 seconds"
                            : "Hyperliquid · Refreshes every 5 seconds"}
                  </p>
                  <ScrollArea
                    className={styles.markets}
                    label="Saved markets"
                    orientation="both"
                    fade={0}
                    focusable={false}
                  >
                    <SortableDataTable
                      minWidth={280}
                      rows={rows}
                      rowKey="id"
                      caption={`${list.name} markets`}
                      itemName={{ one: "market", other: "markets" }}
                      columns={[
                        {
                          key: "id",
                          label: "Market",
                          render: (_, row) => (
                            <button
                              type="button"
                              className={styles.market}
                              title={marketTitle(row.id, row.market)}
                              aria-label={`Open ${marketTitle(row.id, row.market)} chart`}
                              aria-pressed={row.id === instrument.id}
                              disabled={!row.market}
                              onClick={() => onSelect(row.id)}
                            >
                              <MarketLogo base={marketBase(row.id, row.market)} size={20} />
                              <span>
                                <span>{row.market?.base ?? row.id}</span>
                                <small>
                                  {row.market
                                    ? isDelisted(catalog, row.id)
                                      ? "Delisted"
                                      : row.market.kind === "perpetual"
                                        ? "Perpetual"
                                        : `/${row.market.quote}`
                                    : "Unavailable"}
                                </small>
                              </span>
                            </button>
                          ),
                        },
                        {
                          key: "last",
                          label: "Price / 24h",
                          numeric: true,
                          render: (_, row) => (
                            <div className={styles.priceActions}>
                              <span className={styles.quote}>
                                <span>
                                  {row.quote
                                    ? formatPrice(row.quote.last, priceDecimals(row.market))
                                    : "–"}
                                </span>
                                <small
                                  data-direction={
                                    row.quote && !delayed
                                      ? row.quote.change_24h > 0
                                        ? "up"
                                        : row.quote.change_24h < 0
                                          ? "down"
                                          : undefined
                                      : undefined
                                  }
                                >
                                  {row.quote
                                    ? `${formatChange(row.quote.change_24h)}${delayed ? " · Delayed" : ""}`
                                    : isDelisted(catalog, row.id)
                                      ? "Delisted"
                                      : prices.feed || prices.error
                                        ? "Unavailable"
                                        : "Loading"}
                                </small>
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                focusableWhenDisabled
                                disabled={disabled}
                                aria-label={`Remove ${marketTitle(row.id, row.market)} from ${list.name}`}
                                onClick={() => run(state.toggle(list.id, row.id))}
                              >
                                <Icon icon={Cancel01Icon} size={16} />
                              </Button>
                            </div>
                          ),
                        },
                      ]}
                    />
                  </ScrollArea>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** One-click Favorites beside the terminal's market picker. Errors stay visible with the control. */
export function FavoriteMarket({
  state,
  instrument,
  delisted,
}: {
  state: WatchlistState;
  instrument: InstrumentId;
  delisted: boolean;
}) {
  const included = state.document?.lists[0]?.instruments.includes(instrument) ?? false;
  const full = (state.document?.lists[0]?.instruments.length ?? 0) >= API_LIMITS.watchlist_markets;
  return (
    <Button
      variant="ghost"
      size="sm"
      focusableWhenDisabled
      className={styles.favorite}
      aria-label={included ? "Remove market from Favorites" : "Add market to Favorites"}
      aria-pressed={included}
      title={
        !included && full
          ? `Favorites holds up to ${API_LIMITS.watchlist_markets} markets.`
          : included
            ? "Remove from Favorites"
            : "Add to Favorites"
      }
      disabled={
        !state.document || state.busy || state.conflict || (!included && (full || delisted))
      }
      onClick={() => {
        void state.toggle(FAVORITES, instrument).catch(() => {});
      }}
    >
      <Icon icon={StarIcon} size={18} />
    </Button>
  );
}
