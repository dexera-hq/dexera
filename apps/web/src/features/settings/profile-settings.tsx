"use client";

import type { Account } from "@dexera/api-client";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { InlineEdit } from "@/components/arc/inline-edit/inline-edit";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { failureReason } from "@/components/cooldown/failure-reason";
import { USERNAME_RULE, usernameProblem } from "@/lib/credentials";
import { leaveIfSignedOut } from "@/lib/login";
import { changeUsername } from "./api";
import { PortraitEditor } from "./portrait-editor";
import styles from "./settings.module.css";

/** The person as others see them. The picture and the name are edited where they stand. */
export function ProfileSettings({ account }: { account: Account }) {
  const router = useRouter();
  const reduced = useReducedMotion();
  const [renaming, setRenaming] = useState(false);

  const rename = async (username: string) => {
    await changeUsername(username);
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
          failureReason={(error) => {
            leaveIfSignedOut(error);
            return failureReason(error);
          }}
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
              {renaming ? USERNAME_RULE : account.email}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
