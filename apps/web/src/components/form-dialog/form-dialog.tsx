"use client";

import type { ErrorCode } from "@dexera/api-client";
import { type FormEvent, type ReactNode, type RefObject, useRef } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { type Problems, useSubmission } from "@/components/submission/use-submission";
import { focusOnClose } from "@/lib/focus";
import styles from "./form-dialog.module.css";

type Field = "name" | "password" | "note";
export type FormErrors = Problems<Field>;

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
  description,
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
  /** What submitting does, when the title does not say all of it. */
  description?: string;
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
  const { pending, problems, limit, held, submit: run } = useSubmission(fieldOf);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (blocked) return;
    void run(validate(), action, (result) => {
      onOpenChange(false);
      onDone(result);
    });
  };

  const problem = failure === undefined ? problems.form : failure;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Opened from a search or menu that has closed by then: focus goes back to the control that
          opened it, unless something else has taken it. */}
      <DialogContent
        title={title}
        {...(description ? { description } : {})}
        // A menu on its way out takes back the focus `autoFocus` gave, so it is given again here.
        onOpenAutoFocus={(event) => {
          const field = form.current?.querySelector("input");
          if (!field) return;
          event.preventDefault();
          field.focus();
        }}
        onCloseAutoFocus={(event) => focusOnClose(event, returnFocus.current)}
      >
        <form ref={form} className={styles.form} onSubmit={onSubmit} noValidate>
          {children?.(problems)}
          <CooldownNotice {...limit} />
          {problem && !held && (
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
              disabled={blocked || held}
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
