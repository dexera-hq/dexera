"use client";

import { type Account, isAccountAvatar } from "@dexera/api-client";
import { useRouter } from "next/navigation";
import { type ChangeEvent, useEffect, useRef, useState, useTransition } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { Button } from "@/components/arc/button/button";
import { ConfirmMorph } from "@/components/arc/confirm-morph/confirm-morph";
import {
  type RowNotice,
  SettingsGroup,
  SettingsRow,
} from "@/components/settings-list/settings-list";
import { avatarSrc, displayName } from "@/lib/account";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson } from "@/lib/web-client";
import { settingsFailure } from "./failure";
import { PictureProblem, preparePicture } from "./picture";
import styles from "./settings.module.css";
import { UsernameRow } from "./username-row";

/** How the person appears to others, and the address they sign in with. */
export function ProfileSettings({ account }: { account: Account }) {
  return (
    <SettingsGroup title="Profile" description="Your username and picture are shown in chat.">
      <PictureRow account={account} />
      <UsernameRow account={account} />
      <SettingsRow label="Email" hint="Receives your sign-in codes. Only you can see it.">
        <span className={styles.prose} data-sensitive>
          {account.email}
        </span>
      </SettingsRow>
    </SettingsGroup>
  );
}

function PictureRow({ account }: { account: Account }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, refresh] = useTransition();
  const [notice, setNotice] = useState<RowNotice>(null);
  // The question takes the buttons' place, so the row keeps its layout.
  const [asking, setAsking] = useState(false);

  // The remove control leaves with the picture, so its place and focus go back to Upload.
  const shown = useRef(account.avatar);
  useEffect(() => {
    if (shown.current && !account.avatar) {
      setAsking(false);
      requestAnimationFrame(() => upload.current?.focus({ preventScroll: true }));
    }
    shown.current = account.avatar;
  }, [account.avatar]);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // The same file can be chosen again after a failure.
    event.target.value = "";
    if (!file) return;
    setNotice(null);
    setSaving(true);
    try {
      const image = await preparePicture(file);
      await webJson(WEB_API.accountAvatar, isAccountAvatar, { method: "PUT", json: { image } });
      setNotice({ tone: "success", text: "Picture saved." });
      refresh(() => router.refresh());
    } catch (error) {
      setNotice({
        tone: "danger",
        text: error instanceof PictureProblem ? error.message : settingsFailure(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setNotice(null);
    try {
      await webEmpty(WEB_API.accountAvatar, { method: "DELETE" });
    } catch (error) {
      setNotice({ tone: "danger", text: settingsFailure(error) });
      throw error;
    }
    setNotice({ tone: "success", text: "Picture removed." });
    refresh(() => router.refresh());
  };

  return (
    <SettingsRow
      label="Picture"
      hint="PNG, JPEG or WebP, up to 10 MB."
      notice={notice}
      leading={<Avatar name={displayName(account)} size="xl" {...avatarSrc(account.avatar)} />}
    >
      <input
        ref={input}
        type="file"
        className={styles.fileInput}
        accept="image/png,image/jpeg,image/webp"
        aria-label="Picture file"
        tabIndex={-1}
        onChange={choose}
      />
      {!asking && (
        <Button
          ref={upload}
          type="button"
          variant="secondary"
          size="sm"
          loading={saving || refreshing}
          aria-label={account.avatar ? "Replace picture" : "Upload picture"}
          onClick={() => input.current?.click()}
        >
          {account.avatar ? "Replace" : "Upload"}
        </Button>
      )}
      {account.avatar && (
        <div className={styles.confirm}>
          <ConfirmMorph
            key={account.avatar}
            label="Remove"
            prompt="Remove picture?"
            confirmLabel="Remove"
            pendingLabel="Removing"
            doneLabel="Removed"
            disabled={saving || refreshing}
            onStateChange={(state) => setAsking(state !== "idle")}
            onConfirm={remove}
          />
        </div>
      )}
    </SettingsRow>
  );
}
