"use client";

import { isProfileVisibility } from "@dexera/api-client";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/arc/badge/badge";
import { Button } from "@/components/arc/button/button";
import { Skeleton } from "@/components/arc/skeleton/skeleton";
import { Switch } from "@/components/arc/switch/switch";
import { Icon } from "@/components/icon/icon";
import { loginHref } from "@/lib/login";
import { publicProfileHref, ROUTES } from "@/lib/routes";
import { WEB_API } from "@/lib/web-api";
import { failureMessage, isSignedOut, webJson } from "@/lib/web-client";
import styles from "./settings.module.css";

export function ProfilePrivacy({ username }: { username: string | null | undefined }) {
  const router = useRouter();
  const [visibility, setVisibility] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const alive = useRef(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const result = await webJson(WEB_API.accountProfileVisibility, isProfileVisibility, {
          signal,
        });
        if (!signal?.aborted && alive.current) setVisibility(result.public);
      } catch (failure) {
        if (!signal?.aborted && alive.current) {
          if (isSignedOut(failure)) router.replace(loginHref(ROUTES.settings));
          setError(failureMessage(failure));
        }
      } finally {
        if (!signal?.aborted && alive.current) setLoading(false);
      }
    },
    [router],
  );

  useEffect(() => {
    alive.current = true;
    const abort = new AbortController();
    void load(abort.signal);
    return () => {
      alive.current = false;
      abort.abort();
    };
  }, [load]);

  async function save(next: boolean) {
    if (pending.current || visibility === null) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await webJson(WEB_API.accountProfileVisibility, isProfileVisibility, {
        method: "PUT",
        json: { public: next },
      });
      if (alive.current) {
        setVisibility(result.public);
        setNotice(result.public ? "Your profile is now public." : "Your profile is now private.");
      }
    } catch (failure) {
      if (alive.current) {
        if (isSignedOut(failure)) router.replace(loginHref(ROUTES.settings));
        setError(`${failureMessage(failure)} Your change was not saved. Try the switch again.`);
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  return (
    <aside
      className={`${styles.section} ${styles.privacy}`}
      aria-labelledby="privacy-title"
      aria-busy={loading || busy}
    >
      <div className={styles.privacyHeading}>
        <h2 id="privacy-title">Privacy</h2>
        {visibility !== null && <Badge tone="neutral">{visibility ? "Public" : "Private"}</Badge>}
      </div>
      {loading ? (
        <Skeleton lines={3} label="Loading profile visibility" />
      ) : (
        <>
          <div className={styles.privacyToggle}>
            <div>
              <h3 id="public-profile-label">Public profile</h3>
              <p id="public-profile-description">Share your username and photo only.</p>
            </div>
            <Switch
              aria-labelledby="public-profile-label"
              aria-describedby="public-profile-description"
              checked={visibility === true}
              disabled={busy || visibility === null || (!username && !visibility)}
              onCheckedChange={(next) => void save(next)}
            />
          </div>
          {!username && <p>Save a username before making your profile public.</p>}
          {visibility && username && (
            <Link
              className={styles.profileLink}
              href={publicProfileHref(username)}
              prefetch={false}
            >
              View public profile <Icon icon={ArrowUpRight01Icon} size={16} />
            </Link>
          )}
        </>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {!loading && visibility === null && (
        <Button variant="secondary" onClick={() => void load()}>
          Retry loading
        </Button>
      )}
      <p role="status" aria-live="polite" className={styles.feedback}>
        {busy ? "Saving profile visibility…" : notice}
      </p>
    </aside>
  );
}
