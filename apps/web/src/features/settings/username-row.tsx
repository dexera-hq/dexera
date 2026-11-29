"use client";

import { type Account, API_LIMITS, isAccount } from "@dexera/api-client";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { Input } from "@/components/arc/input/input";
import { type RowNotice, SettingsEditRow } from "@/components/settings-list/settings-list";
import { usernameProblem } from "@/lib/credentials";
import { WEB_API } from "@/lib/web-api";
import { webJson } from "@/lib/web-client";
import { settingsFailure } from "./failure";
import styles from "./settings.module.css";

export function UsernameRow({ account }: { account: Account }) {
  const router = useRouter();
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [saved, setSaved] = useState(account.username ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<RowNotice>(null);

  const toggle = (next: boolean) => {
    setDraft(saved);
    setError(undefined);
    setNotice(null);
    setOpen(next);
  };

  const fail = (message: string) => {
    setError(message);
    field.current?.focus();
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const username = draft.trim();
    const problem = usernameProblem(username);
    if (problem) return fail(problem);
    if (username === saved) return toggle(false);
    setBusy(true);
    try {
      const updated = await webJson(WEB_API.accountUsername, isAccount, {
        method: "PUT",
        json: { username },
      });
      setSaved(updated.username ?? username);
      setOpen(false);
      setNotice({ tone: "success", text: "Username saved." });
      router.refresh();
    } catch (failure) {
      fail(settingsFailure(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsEditRow
      label="Username"
      hint="Also works for signing in."
      value={open ? undefined : saved || "Not set"}
      action={saved ? "Change" : "Choose"}
      open={open}
      busy={busy}
      onOpenChange={toggle}
      notice={notice}
    >
      <form className={styles.fields} onSubmit={save} noValidate>
        <Input
          ref={field}
          label="New username"
          description={`${API_LIMITS.username_min_chars} to ${API_LIMITS.username_max_chars} letters, numbers or underscores. Your old name becomes free for others.`}
          value={draft}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          readOnly={busy}
          {...(error ? { error } : {})}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(undefined);
          }}
        />
        <div className={styles.actions}>
          <Button type="submit" size="sm" loading={busy}>
            Save username
          </Button>
        </div>
      </form>
    </SettingsEditRow>
  );
}
