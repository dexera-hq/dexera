"use client";

import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import SegmentedControl from "@/components/arc/segmented-control/segmented-control";
import { fullDate, type Period, type PortfolioView, priceNotice } from "./model";
import styles from "./portfolio.module.css";
import type { usePortfolio } from "./use-portfolio";
import controls from "./view-controls.module.css";

const PERIODS = [
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "all", label: "All time" },
];
const SECTIONS = [
  { id: "portfolio-overview", label: "Overview" },
  { id: "portfolio-positions", label: "Positions" },
  { id: "portfolio-analysis", label: "Analysis" },
  { id: "portfolio-history", label: "History" },
] as const;
const time = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

export function periodLabel(period: Period) {
  return PERIODS.find((option) => option.value === period)!.label;
}

/** One shared period and a persistent way back to each task, without unmounting charts. */
export function PortfolioToolbar({
  view,
  period,
  setPeriod,
  status,
  retry,
}: {
  view: PortfolioView;
  period: Period;
  setPeriod: (period: Period) => void;
  status: ReturnType<typeof usePortfolio>["status"];
  retry: () => void;
}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  useEffect(() => {
    const element = toolbar.current!;
    const main = element.closest("main")!;
    let frame = 0;
    const update = () => {
      frame = 0;
      const threshold = element.getBoundingClientRect().bottom + 32;
      let current: string = SECTIONS[0].id;
      for (const section of SECTIONS) {
        const target = document.getElementById(section.id);
        if (target && target.getBoundingClientRect().top <= threshold) current = section.id;
      }
      const history = document.getElementById("portfolio-history");
      const viewportBottom = Math.min(
        window.innerHeight,
        main.parentElement!.getBoundingClientRect().bottom,
      );
      // A short or empty history cannot reach the top threshold at the end of the page.
      if (history && history.getBoundingClientRect().bottom <= viewportBottom + 1)
        current = "portfolio-history";
      setActive(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(() => {
      main.style.setProperty("--portfolio-toolbar-height", `${element.offsetHeight}px`);
      schedule();
    });
    resize.observe(element);
    resize.observe(main);
    // Capture catches both the desktop dashboard viewport and mobile document scroll.
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    update();
    return () => {
      resize.disconnect();
      document.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
      main.style.removeProperty("--portfolio-toolbar-height");
    };
  }, []);
  const pending = period !== view.period || status === "loading";
  const failed = status === "error" || status === "reconnecting";
  const message = failed
    ? status === "reconnecting"
      ? "Reconnecting… Showing the last available snapshot."
      : "Update failed. Showing the last available snapshot."
    : pending
      ? `Updating portfolio… Showing ${periodLabel(view.period).toLowerCase()}.`
      : "";
  const notice = priceNotice(view.prices);

  return (
    <div ref={toolbar} className={styles.toolbar} data-portfolio-toolbar>
      <div className={styles.toolbarControls}>
        <nav aria-label="Portfolio sections" className={styles.sectionNav}>
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              aria-current={active === section.id ? "location" : undefined}
            >
              {section.label}
            </a>
          ))}
        </nav>
        <SegmentedControl
          className={controls.segmented}
          options={PERIODS}
          value={period}
          onValueChange={(value) => setPeriod(value as Period)}
          label="Performance period"
        />
      </div>
      <div className={styles.toolbarContext}>
        <p className={styles.caption}>
          {fullDate(view.start.date)} to {fullDate(view.current.date)} · UTC · USD
        </p>
        <span className={styles.snapshotTime}>
          Updated{" "}
          <time dateTime={new Date(view.observedAtMs).toISOString()}>
            {time.format(view.observedAtMs)} UTC
          </time>
        </span>
      </div>
      {notice && (
        <p className={styles.priceNotice} data-portfolio-prices={view.prices.source}>
          <Badge size="sm" tone="warning">
            {notice.badge}
          </Badge>
          <span>{notice.text}</span>
        </p>
      )}
      <div role="status" className={message ? styles.updateStatus : styles.srOnly}>
        {message}
        {failed && (
          <Button variant="ghost" onClick={retry}>
            Retry loading
          </Button>
        )}
      </div>
    </div>
  );
}
