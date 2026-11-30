"use client";

import type { ErrorCode } from "@dexera/api-client";
import { type FormEvent, type ReactNode, type RefObject, useRef, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { focusOnClose } from "@/lib/focus";
import { leaveIfSignedOut } from "@/lib/login";
import { errorCode, failureMessage } from "@/lib/web-client";
import styles from "./form-dialog.module.css";

type Field = "name" | "password" | "form";
export type FormErrors = Partial<Record<Field, string>>;

/** Opens and closes a form dialog; `returnFocus` is where focus goes when it closes. */
export type OpenedDialog = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * A dialog holding one form: it submits once at a time and shows each error beside the field it
 * concerns (by the error's code) or above the button. It keeps what it shows as it closes, so it
 * fades out unchanged; the caller mounts it afresh for each opening (a new `key`).
 */
export function FormDialog<T>({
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
  destructive = false,
  blocked = false,
  failure,
  failureAction,
  children,
}: OpenedDialog & {
  title: string;
  submit: string;
  /** Which field an error code concerns; anything else shows above the button. */
  fieldOf: Partial<Record<ErrorCode, Field>>;
  validate: () => FormErrors;
  action: () => Promise<T>;
  onDone: (result: T) => void;
  /** Choices that sit beside the submit button, such as a checkbox. */
  options?: ReactNode;
  /** A confirmation to delete something: the button is a danger, beside Cancel. */
  destructive?: boolean;
  /** Submitting cannot work for now. */
  blocked?: boolean;
  /** Why the last submit failed, when the caller knows and can recover from it. */
  failure?: string | null;
  /** What recovers from that failure. */
  failureAction?: ReactNode;
  children?: (errors: FormErrors) => ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});

  const limit = useCooldown();

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending || blocked || limit.cooldown) return;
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
      if (leaveIfSignedOut(error)) return;
      if (limit.holdFor(error)) return;
      const code = errorCode(error);
      const field = code && fieldOf[code];
      setErrors({ [field ?? "form"]: failureMessage(error) });
    }
  };

  const problem = failure === undefined ? errors.form : failure;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Opened from a search or menu that has closed by then: focus goes back to the control that
          opened it, unless something else has taken it. */}
      <DialogContent
        title={title}
        // A menu on its way out takes back the focus `autoFocus` gave, so it is given again here.
        onOpenAutoFocus={(event) => {
          const field = form.current?.querySelector("input");
          if (!field) return;
          event.preventDefault();
          field.focus();
        }}
        onCloseAutoFocus={(event) => focusOnClose(event, returnFocus.current)}
      >
        <form
          ref={form}
          className={styles.form}
          onSubmit={(event) => void onSubmit(event)}
          noValidate
        >
          {children?.(errors)}
          <CooldownNotice {...limit} />
          {problem && !limit.cooldown && (
            <Alert tone="danger" title={problem}>
              {failureAction}
            </Alert>
          )}
          <div className={styles.formActions}>
            {options && <div className={styles.formOptions}>{options}</div>}
            {destructive && (
              <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
            )}
            <Button
              type="submit"
              size="sm"
              variant={destructive ? "danger" : "primary"}
              loading={pending}
              disabled={blocked || limit.cooldown !== null}
              focusableWhenDisabled
            >
              {submit}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
