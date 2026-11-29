"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Icon } from "@/components/icon/icon";
import { SECTIONS } from "./sections";
import styles from "./settings.module.css";

/** The settings page around its section: a title and the sections, beside it or above it. */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <main className={styles.frame}>
      <div className={styles.page}>
        <h1 className={styles.title}>Settings</h1>
        <nav aria-label="Settings">
          <ul className={styles.nav}>
            {SECTIONS.map(({ href, label, icon }) => {
              const current = pathname === href;
              return (
                <li key={href}>
                  <Link
                    href={href}
                    className={styles.link}
                    aria-current={current ? "page" : undefined}
                  >
                    {current && (
                      <motion.span
                        layoutId="settings-section"
                        className={styles.highlight}
                        transition={motionTokens.spring.morph}
                      />
                    )}
                    <Icon icon={icon} size={18} />
                    <span>{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className={styles.content}>{children}</div>
      </div>
    </main>
  );
}
