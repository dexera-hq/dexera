import Link from "next/link";
import { BackgroundVideo } from "./background-video";
import styles from "./waitlist.module.css";
import { WaitlistForm } from "./waitlist-form";

export function WaitlistPage() {
  return (
    <div className={styles.page}>
      <BackgroundVideo />
      <header className={styles.bar}>
        <span className={styles.wordmark}>Dexera</span>
        <Link href="/sign-in" className={styles.signIn}>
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
        <p>Dexera</p>
      </footer>
    </div>
  );
}
