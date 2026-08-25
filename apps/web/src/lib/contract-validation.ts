import {
  emailSchema,
  passwordSchema,
  validationCodes,
  type ValidationCode,
} from "@dexera/contracts";

import { m } from "./i18n";

const validationMessages = new Map<ValidationCode, () => string>([
  [validationCodes.invalidEmail, m.error_invalid_email],
  [validationCodes.passwordTooShort, m.auth_invalid_password],
  [validationCodes.passwordTooLong, m.auth_password_too_long],
  [validationCodes.invalidInvitationToken, m.error_invalid_invitation],
  [validationCodes.invalidTurnstileToken, m.error_security_required],
]);

export function validationMessage(code: string, fallback: () => string) {
  const message = [...validationMessages].find(([candidate]) => candidate === code)?.[1];
  return (message ?? fallback)();
}

export function validateEmail(value: string) {
  const result = emailSchema.safeParse(value);
  return result.success
    ? ""
    : validationMessage(result.error.issues[0]?.message ?? "", m.error_invalid_email);
}

export function validatePassword(value: string) {
  const result = passwordSchema.safeParse(value);
  return result.success
    ? ""
    : validationMessage(result.error.issues[0]?.message ?? "", m.auth_invalid_password);
}
