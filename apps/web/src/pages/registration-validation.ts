import { isValidEmail } from "@/lib/forms";
import { m } from "@/lib/i18n";

export type RegistrationErrors = {
  name: string;
  email: string;
  password: string;
  terms: string;
};

export const EMPTY_REGISTRATION_ERRORS: RegistrationErrors = {
  name: "",
  email: "",
  password: "",
  terms: "",
};

export function validateRegistration({
  name,
  email,
  password,
  terms,
}: {
  name: string;
  email: string;
  password: string;
  terms: boolean;
}) {
  const errors = { ...EMPTY_REGISTRATION_ERRORS };
  if (!name.trim()) errors.name = m.auth_invalid_name();
  if (!isValidEmail(email)) errors.email = m.error_invalid_email();
  if (password.length < 8) errors.password = m.auth_invalid_password();
  if (!terms) errors.terms = m.auth_accept_terms();
  return errors;
}
