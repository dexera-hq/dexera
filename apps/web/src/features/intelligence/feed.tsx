"use client";

import type { NewsArticle } from "@dexera/api-client";
import { NewsIcon } from "@hugeicons/core-free-icons";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Icon } from "@/components/icon/icon";
import { Loading } from "@/components/loading/loading";
import type { Density } from "@/lib/intelligence-view";
import { formatTime } from "@/lib/time";
import { useMedia } from "@/lib/use-media";
import { ArticleDetail } from "./article-detail";
import { Lean } from "./direction";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, symbolOf } from "./labels";
import type { NewsState } from "./use-news";

/** Wide enough for the list and the story side by side. */
const SPLIT = "(min-width: 960px)";
/** Leans shown in a row; the story shows every one. */
const ROW_LEANS = 4;

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** "Today", "Yesterday" or the date, in the viewer's time zone. */
function dayLabel(ms: number, now: number): string {
  const day = new Date(ms).toDateString();
  if (day === new Date(now).toDateString()) return "Today";
  if (day === new Date(now - 86_400_000).toDateString()) return "Yesterday";
  return dayFormat.format(ms);
}

function byDay(articles: NewsArticle[], now: number) {
  const days: { label: string; articles: NewsArticle[] }[] = [];
  for (const article of articles) {
    const label = dayLabel(article.published_at_ms, now);
    const last = days.at(-1);
    if (last?.label === label) last.articles.push(article);
    else days.push({ label, articles: [article] });
  }
  return days;
}

/** Fixed filler for the skeleton: no real stories. */
function FeedSample() {
  return (
    <div className={styles.feedList}>
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className={styles.row} data-density="comfortable">
          <span className={styles.rowTime}>00:00</span>
          <span className={styles.rowBody}>
            <span className={styles.rowHeadline}>A headline of about this length here</span>
            <span className={styles.rowMeta}>Section · Topic</span>
          </span>
        </div>
      ))}
    </div>
  );
}

type Props = {
  state: NewsState;
  density: Density;
  filtered: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  onClearFilters: () => void;
};

/** Stories newest first, grouped by day, with the chosen story beside them or in a sheet. */
export function Feed({ state, density, filtered, onLoadMore, onRetry, onClearFilters }: Props) {
  const split = useMedia(SPLIT, true);
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const articles = state.kind === "ready" ? state.articles : [];
  const chosen = articles.find((article) => article.id === selected) ?? articles[0] ?? null;
  // The time the list was laid out by, so days do not shift under the reader.
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (state.kind === "ready") setNow(Date.now());
  }, [state.kind]);
  const days = useMemo(() => byDay(articles, now), [articles, now]);

  const choose = (article: NewsArticle, open: boolean) => {
    setSelected(article.id);
    if (open && !split) setSheetOpen(true);
  };

  /** j, k and the arrows move; Enter opens on phones; o opens the story at its source. */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || !chosen) return;
    const index = articles.indexOf(chosen);
    const step =
      event.key === "ArrowDown" || event.key === "j"
        ? 1
        : event.key === "ArrowUp" || event.key === "k"
          ? -1
          : 0;
    if (step) {
      event.preventDefault();
      const next = articles[Math.min(articles.length - 1, Math.max(0, index + step))];
      if (!next) return;
      setSelected(next.id);
      list.current?.querySelector<HTMLElement>(`[data-article="${next.id}"]`)?.focus();
    } else if (event.key === "o") {
      event.preventDefault();
      window.open(chosen.url, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <Loading loading={state.kind === "loading"} label="Loading news" sample={<FeedSample />}>
      {() => {
        if (state.kind === "error")
          return (
            <Alert tone="danger" title={state.message}>
              <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
                Try again
              </Button>
            </Alert>
          );
        if (state.kind !== "ready") return null;
        if (articles.length === 0)
          return (
            <EmptyState
              icon={<Icon icon={NewsIcon} size={24} />}
              title={filtered ? "No stories match" : "No stories yet"}
              description={
                filtered
                  ? "Nothing in this window matches these filters. Widen the window or clear them."
                  : "Stories appear here within five minutes of the source publishing them."
              }
              action={
                filtered ? (
                  <Button type="button" variant="secondary" size="sm" onClick={onClearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          );
        return (
          <div className={styles.feed}>
            <div className={styles.feedColumn}>
              <div className={styles.feedList} ref={list} onKeyDown={onKeyDown}>
                {days.map((day) => (
                  <section key={day.label} aria-label={day.label}>
                    <h3 className={styles.day}>{day.label}</h3>
                    <ul className={styles.rows}>
                      {day.articles.map((article) => (
                        <li key={article.id}>
                          <button
                            type="button"
                            className={styles.row}
                            data-density={density}
                            data-article={article.id}
                            aria-current={split && chosen?.id === article.id ? "true" : undefined}
                            onClick={() => choose(article, true)}
                            onFocus={() => setSelected(article.id)}
                          >
                            <time
                              className={styles.rowTime}
                              dateTime={new Date(article.published_at_ms).toISOString()}
                            >
                              {formatTime(article.published_at_ms)}
                            </time>
                            <span className={styles.rowBody}>
                              <span className={styles.rowHeadline}>{article.headline}</span>
                              <span className={styles.rowMeta}>
                                {article.categories
                                  .map((category) => CATEGORY_LABELS[category])
                                  .join(" · ")}
                              </span>
                            </span>
                            {article.impacts.length > 0 ? (
                              <span className={styles.rowLeans}>
                                {article.impacts.slice(0, ROW_LEANS).map((impact) => (
                                  <Lean
                                    key={impact.instrument}
                                    symbol={symbolOf(impact.instrument)}
                                    direction={impact.direction}
                                  />
                                ))}
                                {article.impacts.length > ROW_LEANS ? (
                                  <span className={styles.leanMore}>
                                    +{article.impacts.length - ROW_LEANS}
                                  </span>
                                ) : null}
                              </span>
                            ) : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              <div className={styles.more}>
                {state.next ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={onLoadMore}
                    disabled={state.more === "loading"}
                  >
                    {state.more === "loading" ? "Loading" : "Show older stories"}
                  </Button>
                ) : (
                  <p className={styles.quiet}>That's every story in this window.</p>
                )}
                {typeof state.more === "object" ? (
                  <p className={styles.problem} role="alert">
                    {state.more.failed}
                  </p>
                ) : null}
                <p className={styles.keys}>
                  <kbd>j</kbd> <kbd>k</kbd> move · <kbd>o</kbd> opens the story
                </p>
              </div>
            </div>
            {split && chosen ? (
              <aside className={styles.detailPane} aria-label="Story">
                <ArticleDetail key={chosen.id} article={chosen} />
              </aside>
            ) : null}
            {!split && chosen ? (
              <Drawer open={sheetOpen} onOpenChange={setSheetOpen}>
                <DrawerContent side="bottom" title="Story" className={styles.sheet}>
                  <ArticleDetail key={chosen.id} article={chosen} />
                </DrawerContent>
              </Drawer>
            ) : null}
          </div>
        );
      }}
    </Loading>
  );
}
