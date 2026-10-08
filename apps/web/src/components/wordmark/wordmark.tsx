import type { Route } from "next";
import Link from "next/link";
import { SITE } from "@/lib/site";
import styles from "./wordmark.module.css";

/** The product name as a wordmark; a link when `href` is set. */
export function Wordmark({ href }: { href?: Route }) {
  return href ? (
    <Link href={href} className={`${styles.wordmark} ${styles.link}`}>
      {SITE.name}
    </Link>
  ) : (
    <span className={styles.wordmark}>{SITE.name}</span>
  );
}
