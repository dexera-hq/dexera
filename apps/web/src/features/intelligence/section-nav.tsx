"use client";

import type { Route } from "next";
import Link from "next/link";
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/icon/icon";
import { BounceSidebar } from "@/components/rare/bounce-sidebar/bounce-sidebar";
import { matchesMedia, REDUCED_MOTION } from "@/lib/use-media";
import styles from "./layout.module.css";
import {
  type Place,
  placeHref,
  SECTION_ICONS,
  SECTION_LABELS,
  SECTIONS,
  type Section,
} from "./sections";

const NAV_LABEL = "Intelligence sections";

/** A plain click moves within the page; one that opens a new tab or window is left to the
 *  browser, so every section still works as a link. */
export function inPage(event: MouseEvent<HTMLAnchorElement>) {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

/** The sections: a rail beside the page on a wide screen, a strip that scrolls sideways above it
 *  on a narrow one. Each is a link to its place, keeping the market followed. */
export function SectionNav({
  place,
  onSection,
}: {
  place: Place;
  onSection: (section: Section) => void;
}) {
  const items = SECTIONS.map((section) => ({
    section,
    label: SECTION_LABELS[section],
    href: placeHref({ ...place, section }) as Route,
    icon: <Icon icon={SECTION_ICONS[section]} size={18} />,
  }));
  const active = SECTIONS.indexOf(place.section);
  const go = (event: MouseEvent<HTMLAnchorElement>, section: Section) => {
    if (!inPage(event)) return;
    event.preventDefault();
    onSection(section);
  };
  return (
    <>
      <div className={styles.rail}>
        <BounceSidebar
          label={NAV_LABEL}
          items={items}
          activeIndex={active}
          // The sections are this page: a click changes the address in place, so a prefetch of
          // each would be a server render for nothing.
          prefetch={false}
          onNavigate={(event, item) => {
            const section = items.find((entry) => entry.href === item.href)?.section;
            if (section) go(event, section);
          }}
        />
      </div>
      <Strip
        items={items}
        active={place.section}
        onNavigate={(event, section) => go(event, section)}
      />
    </>
  );
}

/** The narrow screen's sections, scrolling sideways, fading at the edges they can scroll toward
 *  and keeping the current one in view. */
function Strip({
  items,
  active,
  onNavigate,
}: {
  items: { section: Section; label: string; href: Route; icon: React.ReactNode }[];
  active: Section;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, section: Section) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    const update = () => {
      const max = node.scrollWidth - node.clientWidth;
      const left = node.scrollLeft > 1;
      const right = node.scrollLeft < max - 1;
      setEdges((was) => (was.left === left && was.right === right ? was : { left, right }));
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    node.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, []);

  useEffect(() => {
    const node = scroller.current;
    const current = node?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!node || !current || node.clientWidth === 0) return;
    const frame = node.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    const fade = 32;
    const delta =
      item.left < frame.left + fade
        ? item.left - frame.left - fade
        : item.right > frame.right - fade
          ? item.right - frame.right + fade
          : 0;
    if (delta)
      node.scrollBy({ left: delta, behavior: matchesMedia(REDUCED_MOTION) ? "instant" : "smooth" });
  }, [active]);

  return (
    <nav aria-label={NAV_LABEL} className={styles.stripNav}>
      <div
        ref={scroller}
        className={styles.strip}
        data-left={edges.left || undefined}
        data-right={edges.right || undefined}
      >
        <ul className={styles.stripList}>
          {items.map((item) => (
            <li key={item.section}>
              <Link
                href={item.href}
                prefetch={false}
                className={styles.stripItem}
                aria-current={item.section === active ? "page" : undefined}
                onClick={(event) => onNavigate(event, item.section)}
              >
                {item.icon}
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
