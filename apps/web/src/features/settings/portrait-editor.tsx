"use client";

import { type Account, isAccountAvatar } from "@dexera/api-client";
import { Delete02Icon, ImageUpload01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { useRouter } from "next/navigation";
import { type ComponentProps, useEffect, useRef, useState, useTransition } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { Icon } from "@/components/icon/icon";
import { avatarSrc, displayName } from "@/lib/account";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson } from "@/lib/web-client";
import { settingsFailure } from "./failure";
import { base64, PictureProblem, preparePicture } from "./picture";
import styles from "./settings.module.css";

export type PictureNotice = {
  tone: "success" | "danger";
  text: string;
  undo?: () => void;
} | null;

const put = (image: string) =>
  webJson(WEB_API.accountAvatar, isAccountAvatar, { method: "PUT", json: { image } });

/** The picture's own bytes, so a removal can be undone; null when they can't be read. */
async function bytesOf(avatar: NonNullable<Account["avatar"]>): Promise<string | null> {
  try {
    const response = await fetch(WEB_API.avatarImage(avatar));
    return response.ok ? await base64(await response.blob()) : null;
  } catch {
    return null;
  }
}

/**
 * The picture with a pen on its edge; all of it is the control. Without a picture it opens the
 * file picker, with one it opens a menu. An image can also be dropped on it.
 */
export function PortraitEditor({
  account,
  onNotice,
}: {
  account: Account;
  onNotice: (notice: PictureNotice) => void;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const portrait = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, refresh] = useTransition();
  const [dropping, setDropping] = useState(false);
  const busy = saving || refreshing;
  const { avatar } = account;

  // Gaining or losing the picture replaces the control, and Undo leaves; focus stays with it.
  const had = useRef(avatar);
  useEffect(() => {
    if (Boolean(had.current) !== Boolean(avatar) && document.activeElement === document.body) {
      portrait.current?.focus({ preventScroll: true });
    }
    had.current = avatar;
  }, [avatar]);

  const change = async (work: () => Promise<PictureNotice>) => {
    if (busy) return;
    onNotice(null);
    setSaving(true);
    try {
      onNotice(await work());
      refresh(() => router.refresh());
    } catch (error) {
      onNotice({
        tone: "danger",
        text: error instanceof PictureProblem ? error.message : settingsFailure(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    void change(async () => {
      await put(await preparePicture(file));
      return { tone: "success", text: "Picture saved." };
    });
  };

  const remove = () =>
    change(async () => {
      const image = avatar && (await bytesOf(avatar));
      await webEmpty(WEB_API.accountAvatar, { method: "DELETE" });
      const removed = { tone: "success", text: "Picture removed." } as const;
      return image ? { ...removed, undo: () => restore(image) } : removed;
    });

  const restore = (image: string) =>
    void change(async () => {
      await put(image);
      return { tone: "success", text: "Picture restored." };
    });

  const browse = () => {
    if (!busy) input.current?.click();
  };

  const props = {
    ref: portrait,
    "aria-label": avatar ? "Edit picture" : "Upload picture",
    "aria-busy": busy,
    "data-dropping": dropping ? "" : undefined,
    onDragOver: (event) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDropping(true);
    },
    onDragLeave: () => setDropping(false),
    onDrop: (event) => {
      event.preventDefault();
      setDropping(false);
      upload(event.dataTransfer.files[0]);
    },
  } satisfies ComponentProps<"button"> & { "data-dropping": "" | undefined };
  const face = (
    <>
      <Avatar
        className={styles.face}
        name={displayName(account)}
        size="xl"
        {...avatarSrc(avatar)}
      />
      {busy && <span className={styles.progress} aria-hidden="true" />}
      <span className={styles.pen} aria-hidden="true">
        <Icon icon={PencilEdit02Icon} />
      </span>
    </>
  );

  return (
    <>
      <input
        ref={input}
        type="file"
        className={styles.fileInput}
        accept="image/png,image/jpeg,image/webp"
        aria-label="Picture file"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be chosen again after a failure.
          event.target.value = "";
          upload(file);
        }}
      />
      {avatar ? (
        <DropdownMenu
          label="Picture"
          align="start"
          trigger={
            <button type="button" className={styles.portrait} {...props}>
              {face}
            </button>
          }
          items={[
            {
              label: "Choose another",
              icon: <Icon icon={ImageUpload01Icon} />,
              disabled: busy,
              onSelect: browse,
            },
            {
              label: "Remove picture",
              icon: <Icon icon={Delete02Icon} />,
              destructive: true,
              disabled: busy,
              onSelect: () => void remove(),
            },
          ]}
        />
      ) : (
        <button type="button" className={styles.portrait} {...props} onClick={browse}>
          {face}
        </button>
      )}
    </>
  );
}
