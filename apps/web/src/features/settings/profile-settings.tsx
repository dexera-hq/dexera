"use client";

import { type Account, API_LIMITS, isAccount } from "@dexera/api-client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { usernameProblem } from "@/lib/credentials";
import { WEB_API } from "@/lib/web-api";
import { webJson } from "@/lib/web-client";
import { settingsFailure } from "./failure";
import { type PictureNotice, PortraitEditor } from "./portrait-editor";
import styles from "./settings.module.css";

/** The person as others see them. The picture and the name are edited where they stand. */
export function ProfileSettings({ account }: { account: Account }) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [notice, setNotice] = useState<PictureNotice>(null);

  const rename = async (username: string) => {
    await webJson(WEB_API.accountUsername, isAccount, { method: "PUT", json: { username } });
    router.refresh();
  };

  return (
    <section className={styles.identity} aria-label="Profile">
      <PortraitEditor account={account} onNotice={setNotice} />
      <div className={styles.about}>
        <InlineEdit
          as="h2"
          label="Username"
          value={account.username ?? ""}
          placeholder="Choose a username"
          validate={(name) => usernameProblem(name) ?? null}
          onSave={rename}
          failureReason={settingsFailure}
          // It is what people sign in with, so only Enter or the check renames.
          leaving="keep"
          autoCapitalize="none"
          onEditingChange={setRenaming}
        />
        <p className={styles.prose}>
          {renaming ? (
            `${API_LIMITS.username_min_chars} to ${API_LIMITS.username_max_chars} letters, numbers or underscores. Your old name becomes free for others.`
          ) : (
            <span data-sensitive>{account.email}</span>
          )}
        </p>
        {/* Always present, so assistive technology announces what is put in it. */}
        <div className={styles.notice} data-tone={notice?.tone} role="status">
          {notice?.text}
          {notice?.undo && (
            <button type="button" className={styles.textAction} onClick={notice.undo}>
              Undo
            </button>
          )}
        </div>
        {!renaming && !notice && (
          <p className={styles.prose}>
            Chat shows your name and picture. Your email stays private.
          </p>
        )}
      </div>
    </section>
  );
}
