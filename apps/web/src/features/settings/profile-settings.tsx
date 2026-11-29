"use client";

import { type Account, API_LIMITS, isAccount } from "@dexera/api-client";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { usernameProblem } from "@/lib/credentials";
import { WEB_API } from "@/lib/web-api";
import { webJson } from "@/lib/web-client";
import { settingsFailure } from "./failure";
import { PortraitEditor } from "./portrait-editor";
import styles from "./settings.module.css";

const RULE = `${API_LIMITS.username_min_chars} to ${API_LIMITS.username_max_chars} letters, numbers or underscores`;

/** The person as others see them. The picture and the name are edited where they stand. */
export function ProfileSettings({ account }: { account: Account }) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const [renaming, setRenaming] = useState(false);

  const rename = async (username: string) => {
    await webJson(WEB_API.accountUsername, isAccount, { method: "PUT", json: { username } });
    router.refresh();
  };

  return (
    <section className={styles.identity} aria-label="Profile">
      <PortraitEditor account={account} />
      <div className={styles.about}>
        <InlineEdit
          as="h2"
          label="Username"
          value={account.username ?? ""}
          placeholder="Choose a username"
          validate={(name) => usernameProblem(name) ?? null}
          onSave={rename}
          failureReason={settingsFailure}
          brief
          // It names the person everywhere, so only Enter or the check renames.
          leaving="keep"
          autoCapitalize="none"
          onEditingChange={setRenaming}
        />
        {/* The address makes way for the rule while the name is being typed. */}
        <div className={styles.caption}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.p
              key={renaming ? "rule" : "email"}
              className={renaming ? styles.rule : undefined}
              initial={{ opacity: 0, y: reduced ? 0 : 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduced ? 0 : -4 }}
              transition={{
                duration: motionTokens.duration.fast,
                ease: [...motionTokens.ease.enter],
              }}
              {...(renaming ? {} : { "data-sensitive": "" })}
            >
              {renaming ? RULE : account.email}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
