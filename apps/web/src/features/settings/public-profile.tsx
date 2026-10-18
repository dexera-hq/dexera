import type { PublicProfile } from "@dexera/api-client";
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Icon } from "@/components/icon/icon";
import { Wordmark } from "@/components/wordmark/wordmark";
import { avatarSrc } from "@/lib/account";
import { ROUTES } from "@/lib/routes";
import styles from "./public-profile.module.css";

export function PublicProfileLayout({ children }: { children: ReactNode }) {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Wordmark href={ROUTES.home} />
        <Link href={ROUTES.settings} className={styles.backLink} prefetch={false}>
          <Icon icon={ArrowLeft01Icon} />
          Back to settings
        </Link>
      </header>
      {children}
    </main>
  );
}

export function PublicProfilePage({ profile }: { profile: PublicProfile }) {
  return (
    <section className={styles.profile} aria-label="Public profile">
      <Avatar name={profile.username} size="xl" {...avatarSrc(profile.avatar)} />
      <h1>{profile.username}</h1>
    </section>
  );
}
