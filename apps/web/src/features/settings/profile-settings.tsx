"use client";

import { type Account, API_LIMITS, isAccountAvatar } from "@dexera/api-client";
import { Camera01Icon } from "@hugeicons/core-free-icons";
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
import styles from "./settings.module.css";

const TYPES = ["image/png", "image/jpeg", "image/webp"];
const HELP = `PNG, JPEG or WebP, up to ${API_LIMITS.avatar_bytes / 1024} KiB. Choose a square image for the best fit.`;

/** Read only bounded raster files, and confirm the browser can display them before saving. */
async function picture(file: File): Promise<string> {
  if (!TYPES.includes(file.type) || file.size === 0 || file.size > API_LIMITS.avatar_bytes) {
    throw new Error(HELP);
  }
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("This file could not be read. Choose it again."));
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = data;
  try {
    await image.decode();
  } catch {
    throw new Error("This image could not be opened. Choose another PNG, JPEG or WebP image.");
  }
  return data;
}

export function ProfileSettings({ account }: { account: Account }) {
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
          <Avatar
            name={displayName(account)}
            size="xl"
            {...(draft ? { src: draft } : avatarSrc(avatar))}
          />
          <div>
            <p className={styles.name}>{displayName(account)}</p>
            <p>
              {draft
                ? "Preview. Save your photo to apply it."
                : avatar
                  ? "Your current profile photo."
                  : "Your initials appear until you add a photo."}
            </p>
          </div>
        </div>
        <div className={styles.picker}>
          <div className={styles.pickerRow}>
            <Button
              variant="secondary"
              disabled={busy}
              aria-describedby="photo-filename photo-help"
              onClick={() => input.current?.click()}
            >
              <Icon icon={Camera01Icon} />
              Choose photo
            </Button>
            <p id="photo-filename" className={styles.filename}>
              {filename || "No new photo selected"}
            </p>
          </div>
          <p id="photo-help">{HELP}</p>
        </div>
        <input
          ref={input}
          aria-label="Choose a profile photo"
          hidden
          type="file"
          accept={TYPES.join(",")}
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
    </main>
  );
}
