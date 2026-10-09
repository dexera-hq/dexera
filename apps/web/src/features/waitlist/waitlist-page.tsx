import Link from "next/link";
import { Wordmark } from "@/components/wordmark/wordmark";
import { ROUTES } from "@/lib/routes";
import { SITE } from "@/lib/site";
import { BackgroundVideo } from "./background-video";
import styles from "./waitlist.module.css";
import { WaitlistForm } from "./waitlist-form";

export function WaitlistPage() {
  return (
    <div className={styles.page}>
      <BackgroundVideo />
      <header className={styles.bar}>
        <Wordmark />
        <Link href={ROUTES.login} className={styles.signIn}>
          Sign in
        </Link>
      </header>
      <main className={styles.hero}>
        <h1 className={styles.title}>Trade on-chain with a clearer view</h1>
        <p className={styles.lede}>
          Charts, DEX trading, backtests and portfolio stats in one workspace.
        </p>
        <WaitlistForm />
      </main>
      <footer className={styles.foot}>
        <p>{SITE.name}</p>
      </footer>
    </div>
  );
}
