"use client";

import type { Route } from "next";
import Link from "next/link";
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Icon } from "@/components/icon/icon";
import { BounceSidebar } from "@/components/rare/bounce-sidebar/bounce-sidebar";
import { isPlainClick } from "@/lib/plain-click";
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

type SectionItem = { section: Section; label: string; href: Route; icon: ReactNode };

/** The sections: a rail beside the page on a wide screen, a strip that scrolls sideways above it
 *  on a narrow one. Each is a link to its place, keeping the market followed. */
export function SectionNav({
  place,
  onSection,
}: {
  place: Place;
  onSection: (section: Section) => void;
}) {
  const items = SECTIONS.map<SectionItem>((section) => ({
    section,
    label: SECTION_LABELS[section],
    href: placeHref({ ...place, section }),
    icon: <Icon icon={SECTION_ICONS[section]} size={18} />,
  }));
  const active = SECTIONS.indexOf(place.section);
  // A plain click moves within the page, any other is left to the browser.
  const go = (event: MouseEvent<HTMLAnchorElement>, { section }: SectionItem) => {
    if (!isPlainClick(event)) return;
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
          onNavigate={go}
        />
      </div>
      <Strip items={items} active={place.section} onNavigate={go} />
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
  items: readonly SectionItem[];
  active: Section;
  onNavigate: (event: MouseEvent<HTMLAnchorElement>, item: SectionItem) => void;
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
                onClick={(event) => onNavigate(event, item)}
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
