"use client";

import { API_LIMITS, type ChatRoom } from "@dexera/api-client";
import { useState } from "react";
import { Checkbox } from "@/components/arc/checkbox/checkbox";
import { Input } from "@/components/arc/input/input";
import {
  FormDialog,
  type FormErrors,
  type OpenedDialog,
} from "@/components/form-dialog/form-dialog";
import { createRoom, joinRoom } from "./api";
import { lengthError, tidyName } from "./rooms";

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
}: OpenedDialog & { onCreated: (room: ChatRoom) => void }) {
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
        const errors: FormErrors = {};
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
}: OpenedDialog & { onJoined: (room: ChatRoom) => void }) {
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
        const errors: FormErrors = {};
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
