"use client";
import { API_LIMITS, isJournalPage, type JournalEntry } from "@dexera/api-client";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Input } from "@/components/arc/input/input";
import { SortableDataTable } from "@/components/arc/sortable-data-table/sortable-data-table";
import { Loading } from "@/components/loading/loading";
import { leaveIfSignedOut } from "@/lib/login";
import { WEB_API } from "@/lib/web-api";
import { failureMessage, webJson } from "@/lib/web-client";
import { pnlTone } from "./colors";
import styles from "./journal.module.css";
import { dateTime, signedMoney, type Trade, tradeView } from "./model";

type Props = { revision: number; onOpen: (trade: Trade, trigger: HTMLButtonElement) => void };
export function JournalList({ revision, onOpen }: Props) {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  // Fetches never replace an editor's draft; opening a trade reads its version independently.
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    void webJson(WEB_API.journal, isJournalPage, { signal: controller.signal })
      .then((page) => {
        if (controller.signal.aborted) return;
        setEntries(page.entries);
        setLoaded(true);
      })
      .catch((failure) => {
        if (!controller.signal.aborted && !leaveIfSignedOut(failure))
          setError(failureMessage(failure));
      });
    return () => controller.abort();
  }, [revision, attempt]);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  const text = query.trim().toLowerCase();
  const rows = entries
    .filter((entry) =>
      `${entry.trade.asset} ${entry.trade.id} ${entry.notes} ${entry.tags.join(" ")}`
        .toLowerCase()
        .includes(text),
    )
    .map((entry) => ({
      ...tradeView(entry.trade),
      notes: entry.notes,
      tags: entry.tags,
      updated: entry.updated_at_ms,
      key: `${entry.trade.wallet_id}/${entry.trade.trade_number}`,
    }));
  return (
    <div className={styles.list}>
      <Input
        label="Search journal"
        hideLabel
        type="search"
        value={query}
        maxLength={API_LIMITS.portfolio_search_chars}
        placeholder="Search asset, notes or tags"
        onChange={(event) => setQuery(event.target.value)}
      />
      <p className={styles.caption}>All saved trades, across wallets and dates.</p>
      {error && (
        <Alert tone="warning" title={error}>
          <Button variant="secondary" size="sm" onClick={refresh}>
            Reload journal
          </Button>
        </Alert>
      )}
      <Loading
        loading={!loaded && !error}
        label="Loading trading journal"
        sample={<div className={styles.sample} />}
      >
        {() =>
          rows.length ? (
            <SortableDataTable
              rows={rows}
              rowKey="key"
              caption="Trading journal"
              columns={[
                {
                  key: "asset",
                  label: "Trade",
                  sortable: true,
                  render: (_, row) => (
                    <Button
                      variant="ghost"
                      className={styles.open}
                      aria-label={`Review ${row.asset} trade ${row.id}`}
                      onClick={(event) => onOpen(row, event.currentTarget)}
                    >
                      {row.asset} · {row.side === "long" ? "Long" : "Short"}
                    </Button>
                  ),
                },
                {
                  key: "notes",
                  label: "Notes",
                  render: (_, row) => <p className={styles.preview}>{row.notes || "–"}</p>,
                },
                {
                  key: "tags",
                  label: "Tags",
                  render: (_, row) => (
                    <div className={styles.tags}>
                      {row.tags.map((tag) => (
                        <Badge key={tag} size="sm">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  ),
                },
                {
                  key: "netCents",
                  label: "Net result",
                  numeric: true,
                  sortable: true,
                  render: (_, row) => (
                    <span data-pnl={pnlTone(row.netCents)}>
                      {row.netCents === null ? "Unknown" : signedMoney(row.netCents)}
                    </span>
                  ),
                },
                {
                  key: "updated",
                  label: "Updated",
                  sortable: true,
                  render: (_, row) => dateTime(new Date(row.updated).toISOString()),
                },
              ]}
            />
          ) : loaded && !error ? (
            <EmptyState
              title={query ? "No matching entries" : "No journal entries yet"}
              description={
                query
                  ? "Try another asset, note or tag."
                  : "Open a trade from History to add notes and tags."
              }
            />
          ) : null
        }
      </Loading>
    </div>
  );
}
