"use client";

import { API_LIMITS, type ChatRoom, type ErrorCode } from "@dexera/api-client";
import { type FormEvent, type ReactNode, type RefObject, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { Input } from "@/components/arc/input/input";
import { focusOnClose } from "@/lib/focus";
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
 * A dialog holding one form: it submits once at a time and shows each error beside the field it
 * concerns (by the error's code) or above the button. It keeps what it shows as it closes, so it
 * fades out unchanged; the caller mounts it afresh for each opening (a new `key`).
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
      // Still pending as it closes, so the button keeps its spinner through the exit.
      onOpenChange(false);
      onDone(result);
    } catch (error) {
      setPending(false);
      if (isSignedOut(error)) return goToLogin();
      const code = errorCode(error);
      const field = code && fieldOf[code];
      setErrors({ [field ?? "form"]: failureMessage(error) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Opened from the room search, which has closed by then: focus goes back to the room
          switcher, unless something else has taken it. */}
      <DialogContent
        title={title}
        onCloseAutoFocus={(event) => focusOnClose(event, returnFocus.current)}
      >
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
      </DialogContent>
    </Dialog>
  );
}

type FieldProps = { value: string; onChange: (value: string) => void; error?: string };

/** Why a room name is outside the API's limits, which no room's name is either. */
const roomNameError = (name: string) =>
  lengthError(tidyName(name), API_LIMITS.room_name_min_chars, API_LIMITS.room_name_max_chars);

/** Why a password is outside the API's limits, which no room's password is either. */
const roomPasswordError = (password: string) =>
  lengthError(password, API_LIMITS.room_password_min_chars, API_LIMITS.room_password_max_chars);

/**
 * A room's name, as both forms ask for it. Twice the limit can be typed, so a name over it says
 * so rather than being cut short.
 */
function RoomNameInput({ value, onChange, error }: FieldProps) {
  return (
    <Input
      label="Room name"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={API_LIMITS.room_name_max_chars * 2}
      autoComplete="off"
      error={error}
      autoFocus
    />
  );
}

/**
 * A private room's password: a new one when creating, the room's own when joining. Twice the limit
 * can be typed, as for the name.
 */
function RoomPasswordInput({
  value,
  onChange,
  error,
  autoComplete,
}: FieldProps & { autoComplete: "new-password" | "current-password" }) {
  return (
    <Input
      label="Password"
      type="password"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={API_LIMITS.room_password_max_chars * 2}
      autoComplete={autoComplete}
      error={error}
    />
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
        const nameError = roomNameError(name);
        if (nameError) errors.name = nameError;
        const passwordError = isPrivate && roomPasswordError(password);
        if (passwordError) errors.password = passwordError;
        return errors;
      }}
      action={() => createRoom({ name: tidyName(name), ...(isPrivate ? { password } : {}) })}
      onDone={onCreated}
    >
      {(errors) => (
        <>
          <RoomNameInput value={name} onChange={setName} error={errors.name} />
          {isPrivate && (
            <RoomPasswordInput
              value={password}
              onChange={setPassword}
              error={errors.password}
              autoComplete="new-password"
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
        // The API refuses a join without saying why, but a value outside the limits matches no
        // room, so it says so beside its field.
        const errors: Errors = {};
        const nameError = tidyName(name) ? roomNameError(name) : "Enter the room's name.";
        if (nameError) errors.name = nameError;
        const passwordError = password ? roomPasswordError(password) : "Enter the room's password.";
        if (passwordError) errors.password = passwordError;
        return errors;
      }}
      action={() => joinRoom({ name: tidyName(name), password })}
      onDone={onJoined}
    >
      {(errors) => (
        <>
          <RoomNameInput value={name} onChange={setName} error={errors.name} />
          <RoomPasswordInput
            value={password}
            onChange={setPassword}
            error={errors.password}
            autoComplete="current-password"
          />
        </>
      )}
    </FormDialog>
  );
}
