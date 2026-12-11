"use client";

import type { NewsArticle } from "@dexera/api-client";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Drawer, DrawerContent } from "@/components/arc/drawer/drawer";
import { Loading, LoadingSample } from "@/components/loading/loading";
import type { RowStyle } from "@/lib/intelligence-view";
import { formatTime } from "@/lib/time";
import { useMedia } from "@/lib/use-media";
import { ArticleDetail, ArticleSample } from "./article-detail";
import { Lean } from "./direction";
import { NewsEmpty, noStories } from "./empty";
import { RowStyleToggle } from "./filters";
import styles from "./intelligence.module.css";
import { CATEGORY_LABELS, symbolOf } from "./labels";
import type { NewsState } from "./use-news";

/** Wide enough for the list and the story side by side. */
const SPLIT = "(min-width: 960px)";
/** Leans shown in a row; the story shows every one. */
const ROW_LEANS = 4;

/** The stories a first page holds, the API's default. Most days fill it, so a skeleton this long
 *  is as tall as what replaces it. */
const PAGE = 30;

/** Fixed filler for the skeleton: no real stories, a page of them in the reader's row style. Most
 *  rows name a market or two, as most stories do. */
function FeedSample({ rows }: { rows: RowStyle }) {
  return (
    <ul className={styles.rows}>
      {Array.from({ length: PAGE }, (_, index) => (
        <li key={index} className={styles.row} data-rows={rows}>
          <span className={styles.rowTime}>Time</span>
          <span className={styles.rowBody}>
            <span className={styles.rowHeadline}>A headline of about this length here</span>
            <span className={styles.rowMeta}>Section · Topic</span>
          </span>
          {index % 3 === 2 ? null : (
            <span className={styles.rowLeans}>
              <span className={styles.lean}>Market</span>
              <span className={styles.lean}>Market</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** One story in the list: its time, headline, topics and the first markets it may move. */
function StoryRow({
  article,
  rows,
  current,
  onOpen,
  onFocus,
}: {
  article: NewsArticle;
  rows: RowStyle;
  /** Shown beside the list. */
  current: boolean;
  onOpen: () => void;
  onFocus: () => void;
}) {
  const extra = article.impacts.length - ROW_LEANS;
  return (
    <button
      type="button"
      className={styles.row}
      data-rows={rows}
      data-article={article.id}
      aria-current={current ? "true" : undefined}
      onClick={onOpen}
      onFocus={onFocus}
    >
      <time className={styles.rowTime} dateTime={new Date(article.published_at_ms).toISOString()}>
        {formatTime(article.published_at_ms)}
      </time>
      <span className={styles.rowBody}>
        <span className={styles.rowHeadline}>{article.headline}</span>
        <span className={styles.rowMeta}>
          {article.categories.map((category) => CATEGORY_LABELS[category]).join(" · ")}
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
          {extra > 0 ? <span className={styles.leanMore}>+{extra}</span> : null}
        </span>
      ) : null}
    </button>
  );
}

type Props = {
  state: NewsState;
  /** The day shown, as its heading says it. */
  heading: string;
  isToday: boolean;
  rows: RowStyle;
  onRowsChange: (rows: RowStyle) => void;
  /** The story to open first, else the newest. */
  story?: string | null;
  filtered: boolean;
  /** The topic and market filters. */
  filters: ReactNode;
  onLoadMore: () => void;
  onRetry: () => void;
  onClearFilters: () => void;
};

/** The day's stories newest first, with the chosen story beside them or in a sheet. The heading
 *  and the filters stay while stories load or when none match. */
export function Feed({
  state,
  heading,
  isToday,
  rows,
  onRowsChange,
  story = null,
  filtered,
  filters,
  onLoadMore,
  onRetry,
  onClearFilters,
}: Props) {
  const split = useMedia(SPLIT, true);
  const [selected, setSelected] = useState<string | null>(story);
  const [sheetOpen, setSheetOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const articles = state.kind === "ready" ? state.articles : [];
  const chosen = articles.find((article) => article.id === selected) ?? articles[0] ?? null;

  const choose = (article: NewsArticle, open: boolean) => {
    setSelected(article.id);
    if (open && !split) setSheetOpen(true);
  };

  /** j, k and the arrows move; o opens the story at its source. */
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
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

  const loading = state.kind === "loading";
  // While stories load the story's column is held for them, as most days have some.
  const splitView = split && (loading || articles.length > 0);

  return (
    <div className={styles.feed} data-split={splitView ? "" : undefined}>
      <div className={styles.feedColumn}>
        <section className={styles.feedList} aria-labelledby="intelligence-day">
          <div className={styles.feedHead}>
            <h2 id="intelligence-day" className={styles.feedHeading}>
              {heading}
            </h2>
            <div className={styles.feedTools}>
              {filters}
              <RowStyleToggle value={rows} onChange={onRowsChange} />
            </div>
          </div>
          <Loading loading={loading} label="Loading news" sample={<FeedSample rows={rows} />}>
            {() => {
              if (state.kind === "error")
                return (
                  <div className={styles.feedState}>
                    <Alert tone="danger" title={state.message}>
                      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
                        Try again
                      </Button>
                    </Alert>
                  </div>
                );
              if (articles.length === 0)
                return (
                  <NewsEmpty
                    place="feed"
                    {...(filtered
                      ? {
                          title: "No stories match",
                          description: "Nothing on this day matches these filters.",
                          action: { label: "Clear filters", onClick: onClearFilters },
                        }
                      : noStories(isToday))}
                  />
                );
              return (
                <ul className={styles.rows} ref={list} onKeyDown={onKeyDown}>
                  {articles.map((article) => (
                    <li key={article.id}>
                      <StoryRow
                        article={article}
                        rows={rows}
                        current={split && chosen?.id === article.id}
                        onOpen={() => choose(article, true)}
                        onFocus={() => setSelected(article.id)}
                      />
                    </li>
                  ))}
                </ul>
              );
            }}
          </Loading>
        </section>
        {state.kind === "ready" && state.next ? (
          <div className={styles.more}>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onLoadMore}
              disabled={state.more === "loading"}
            >
              {state.more === "loading" ? "Loading" : "Show older stories"}
            </Button>
            {typeof state.more === "object" ? (
              <p className={styles.problem} role="alert">
                {state.more.failed}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {split && loading ? (
        <aside className={styles.detailPane} aria-label="Story">
          <LoadingSample label="Loading the story" sample={<ArticleSample />} />
        </aside>
      ) : split && chosen ? (
        // A story of its own opens at its top.
        <aside key={chosen.id} className={styles.detailPane} aria-label="Story">
          <ArticleDetail article={chosen} />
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
}
