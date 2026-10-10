"use client";

import { API_LIMITS, type ChatRoom, type ErrorCode } from "@dexera/api-client";
import { type FormEvent, type ReactNode, type RefObject, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Input } from "@/components/arc/input/input";
import { goToLogin } from "@/lib/login";
import { errorCode, failureMessage, isSignedOut } from "@/lib/web-client";
import { createRoom, joinRoom } from "./api";
import { lengthError, tidyName } from "./rooms";
import styles from "./rooms.module.css";

type Field = "name" | "password" | "form";
type Errors = Partial<Record<Field, string>>;

/** Opens and closes a form dialog; `returnFocus` is where focus goes when it closes. */
type Opened = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * A dialog holding one form: it submits once at a time, shows each error beside the field it
 * concerns (by the error's code) or above the button, and starts fresh each time it opens.
 */
function FormDialog<T>({
  open,
  onOpenChange,
  returnFocus,
  title,
  submit,
  fieldOf,
  validate,
  action,
  onDone,
  options,
  children,
}: Opened & {
  title: string;
  submit: string;
  /** Which field an error code concerns; anything else shows above the button. */
  fieldOf: Partial<Record<ErrorCode, Field>>;
  validate: () => Errors;
  action: () => Promise<T>;
  onDone: (result: T) => void;
  /** Choices that sit beside the submit button, such as a checkbox. */
  options?: ReactNode;
  children: (errors: Errors) => ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Errors>({});

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const invalid = validate();
    setErrors(invalid);
    if (Object.keys(invalid).length > 0) return;
    setPending(true);
    try {
      const result = await action();
      setErrors({});
      onOpenChange(false);
      onDone(result);
    } catch (error) {
      if (isSignedOut(error)) return goToLogin();
      const code = errorCode(error);
      const field = code && fieldOf[code];
      setErrors({ [field ?? "form"]: failureMessage(error) });
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setErrors({});
        onOpenChange(next);
      }}
    >
      {/* Opened from the room search, which has closed by then, so focus goes to its trigger. */}
      <DialogContent
        title={title}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus();
        }}
      >
        {open && (
          <form className={styles.form} onSubmit={(event) => void onSubmit(event)} noValidate>
            {children(errors)}
            {errors.form && <Alert tone="danger" title={errors.form} />}
            <div className={styles.formActions}>
              {options && <div className={styles.formOptions}>{options}</div>}
              <Button type="submit" size="sm" loading={pending}>
                {submit}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Creates a public room, or a private one with a password. */
export function CreateRoomDialog({
  onCreated,
  ...opened
}: Opened & { onCreated: (room: ChatRoom) => void }) {
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [password, setPassword] = useState("");
  return (
    <FormDialog
      {...opened}
      title="Create a room"
      submit="Create room"
      options={
        <Checkbox
          label="Private"
          checked={isPrivate}
          onCheckedChange={(next) => setIsPrivate(next === true)}
        />
      }
      fieldOf={{
        invalid_room_name: "name",
        room_name_taken: "name",
        invalid_room_password: "password",
      }}
      validate={() => {
        const errors: Errors = {};
        const nameError = lengthError(
          tidyName(name),
          API_LIMITS.room_name_min_chars,
          API_LIMITS.room_name_max_chars,
        );
        if (nameError) errors.name = nameError;
        const passwordError =
          isPrivate &&
          lengthError(
            password,
            API_LIMITS.room_password_min_chars,
            API_LIMITS.room_password_max_chars,
          );
        if (passwordError) errors.password = passwordError;
        return errors;
      }}
      action={() => createRoom({ name: tidyName(name), ...(isPrivate ? { password } : {}) })}
      onDone={(room) => {
        setName("");
        setPassword("");
        setIsPrivate(false);
        onCreated(room);
      }}
    >
      {(errors) => (
        <>
          <Input
            label="Room name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={API_LIMITS.room_name_max_chars * 2}
            autoComplete="off"
            error={errors.name}
            autoFocus
          />
          {isPrivate && (
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              error={errors.password}
            />
          )}
        </>
      )}
    </FormDialog>
  );
}

/** Joins a private room by its exact name and password. */
export function JoinRoomDialog({
  onJoined,
  ...opened
}: Opened & { onJoined: (room: ChatRoom) => void }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  return (
    <FormDialog
      {...opened}
      title="Join a private room"
      submit="Join room"
      fieldOf={{}}
      validate={() => {
        const errors: Errors = {};
        if (!tidyName(name)) errors.name = "Enter the room's name.";
        if (!password) errors.password = "Enter the room's password.";
        return errors;
      }}
      action={() => joinRoom({ name: tidyName(name), password })}
      onDone={(room) => {
        setName("");
        setPassword("");
        onJoined(room);
      }}
    >
      {(errors) => (
        <>
          <Input
            label="Room name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={API_LIMITS.room_name_max_chars * 2}
            autoComplete="off"
            error={errors.name}
            autoFocus
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            maxLength={API_LIMITS.room_password_max_chars}
            autoComplete="current-password"
            error={errors.password}
          />
        </>
      )}
    </FormDialog>
  );
}
