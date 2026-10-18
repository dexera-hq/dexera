"use client";

import { type Account, AVATAR_TYPES, isAccountAvatar } from "@dexera/api-client";
import { PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { Icon } from "@/components/icon/icon";
import { avatarSrc, displayName } from "@/lib/account";
import { loginHref } from "@/lib/login";
import { ROUTES } from "@/lib/routes";
import { WEB_API } from "@/lib/web-api";
import { failureMessage, isSignedOut, webEmpty, webJson } from "@/lib/web-client";
import { CredentialsSettings } from "./credentials-settings";
import { PHOTO_HELP, picture } from "./picture";
import styles from "./settings.module.css";

export function ProfileSettings({
  account,
  passwordUpdated = false,
}: {
  account: Account;
  passwordUpdated?: boolean;
}) {
  const router = useRouter();
  const [avatar, setAvatar] = useState(account.avatar);
  const [draft, setDraft] = useState<string>();
  const [filename, setFilename] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (failure) {
      if (alive.current) {
        if (isSignedOut(failure)) router.replace(loginHref(ROUTES.settings));
        setError(
          failure instanceof Error
            ? failureMessage(failure, failure.message)
            : "Your photo could not be saved. Try again.",
        );
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function clearDraft() {
    setDraft(undefined);
    setFilename("");
    if (input.current) input.current.value = "";
  }

  return (
    <main className={styles.page}>
      <header>
        <h1>Profile settings</h1>
      </header>
      <section className={styles.section} aria-labelledby="profile-picture">
        <h2 id="profile-picture">Profile photo</h2>
        <div className={styles.identity}>
          <button
            type="button"
            className={styles.photoButton}
            aria-label="Change profile photo"
            aria-describedby={filename ? "photo-help photo-filename" : "photo-help"}
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <Avatar
              name={displayName(account)}
              size="xl"
              {...(draft ? { src: draft } : avatarSrc(avatar))}
            />
            <span className={styles.editPhoto} aria-hidden="true">
              <Icon icon={PencilEdit02Icon} size={18} />
            </span>
          </button>
          <div>
            <p className={styles.name}>{displayName(account)}</p>
            <p>
              {draft
                ? "Preview. Save your photo to apply it."
                : avatar
                  ? "Your current profile photo."
                  : "Your initials appear until you add a photo."}
            </p>
            {filename && <p id="photo-filename">{filename}</p>}
          </div>
        </div>
        <p id="photo-help">{PHOTO_HELP}</p>
        <input
          ref={input}
          aria-label="Choose a profile photo"
          hidden
          type="file"
          accept={AVATAR_TYPES.join(",")}
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (!file) return;
            setDraft(undefined);
            setFilename(file.name);
            void run(async () => {
              const data = await picture(file);
              if (alive.current) setDraft(data);
            });
          }}
        />
        <div className={styles.actions}>
          <Button
            disabled={!draft || busy}
            loading={busy}
            onClick={() =>
              void run(async () => {
                if (!draft) return;
                const result = await webJson(WEB_API.accountAvatar, isAccountAvatar, {
                  method: "PUT",
                  json: { image: draft.split(",")[1] },
                });
                if (!alive.current) return;
                setAvatar(result.avatar);
                clearDraft();
                setNotice("Profile photo saved.");
                router.refresh();
              })
            }
          >
            Save photo
          </Button>
          {draft && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                clearDraft();
                setError("");
                setNotice("");
              }}
            >
              Cancel selection
            </Button>
          )}
          {avatar && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await webEmpty(WEB_API.accountAvatar, { method: "DELETE" });
                  if (!alive.current) return;
                  setAvatar(undefined);
                  clearDraft();
                  setNotice("Profile photo removed. Your initials are shown instead.");
                  router.refresh();
                })
              }
            >
              Remove photo
            </Button>
          )}
        </div>
        <div className={styles.feedback}>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <p role="status" aria-live="polite">
            {busy ? "Updating your photo…" : notice}
          </p>
        </div>
      </section>
      <CredentialsSettings account={account} passwordUpdated={passwordUpdated} />
    </main>
  );
}
