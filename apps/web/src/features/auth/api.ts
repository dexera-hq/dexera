import type {
  EmailCodeRequest,
  ErrorCode,
  PasswordResetRequest,
  PasswordSessionRequest,
  RegistrationRequest,
  SessionRequest,
} from "@dexera/api-client";
import { type Cooldown, cooldownOf } from "@/components/cooldown/use-cooldown";
import { displayName } from "@/lib/account";
import { type SentCode, sentCode } from "@/lib/email-code";
import { isCodeSent, isSignedIn, type SignedIn, WEB_API } from "@/lib/web-api";
import { errorCode, failureMessage, webJson } from "@/lib/web-client";

/** A field of the sign-in and sign-up forms that a refusal can concern. */
export type AuthField = "email" | "username" | "password" | "login" | "code";

/** A refusal in the route's own words, the field it concerns and the limit it met, if any. */
export type AuthFailure = {
  ok: false;
  message: string;
  code?: ErrorCode;
  field?: AuthField;
  cooldown?: Cooldown;
};

export type AuthResult<T> = ({ ok: true } & T) | AuthFailure;

/** A code is on its way. */
export type CodeSentResult = AuthResult<{ sent: SentCode }>;

/** What a code is asked for: a sign in, a sign up under a name (checked first), or a reset. */
export type CodeIntent =
  | { purpose: "sign-in" }
  | { purpose: "sign-up"; username: string }
  | { purpose: "reset" };

/** Signed in: the name to greet, and whether this request created the account. */
export type SignedInResult = AuthResult<{ name: string; created: boolean }>;

/** What sign up asks for besides the code. */
export type Registration = { email: string; username: string; password: string };

/** The field each error code concerns; others show on the form as a whole. */
const FIELDS: Partial<Record<ErrorCode, AuthField>> = {
  invalid_email: "email",
  invalid_username: "username",
  username_taken: "username",
  invalid_password: "password",
  invalid_credentials: "password",
  invalid_code: "code",
  too_many_attempts: "code",
  no_account: "code",
};

function failure(error: unknown): AuthFailure {
  const code = errorCode(error);
  const field = code && FIELDS[code];
  const cooldown = cooldownOf(error);
  return {
    ok: false,
    message: failureMessage(error),
    ...(code ? { code } : {}),
    ...(field ? { field } : {}),
    ...(cooldown ? { cooldown } : {}),
  };
}

const signedIn = ({ session, account_created }: SignedIn): SignedInResult => ({
  ok: true,
  name: displayName(session.account),
  created: account_created,
});

async function attempt<T>(run: () => Promise<AuthResult<T>>): Promise<AuthResult<T>> {
  try {
    return await run();
  } catch (error) {
    return failure(error);
  }
}

function codeRequest(email: string, intent: CodeIntent): EmailCodeRequest {
  switch (intent.purpose) {
    case "sign-in":
      return { email };
    case "sign-up":
      return { email, username: intent.username };
    case "reset":
      return { email, purpose: "reset_password" };
  }
}

/**
 * Sends a code for `intent`. The answer never says whether the address has an account: only the
 * code can prove that.
 */
export function requestCode(email: string, intent: CodeIntent): Promise<CodeSentResult> {
  return attempt(async () => {
    const accepted = await webJson(WEB_API.authCode, isCodeSent, {
      method: "POST",
      json: codeRequest(email, intent),
      expect: 202,
    });
    return { ok: true, sent: sentCode(accepted) };
  });
}

export function verifyCode(email: string, code: string): Promise<SignedInResult> {
  return attempt(async () =>
    signedIn(
      await webJson(WEB_API.authSession, isSignedIn, {
        method: "POST",
        json: { email, code } satisfies SessionRequest,
      }),
    ),
  );
}

/**
 * Signs up. An address that already has an account signs in to it instead: a refused sign up
 * leaves the code unspent, and the code proves the address either way.
 */
export async function register(details: Registration, code: string): Promise<SignedInResult> {
  try {
    return signedIn(
      await webJson(WEB_API.authRegistration, isSignedIn, {
        method: "POST",
        json: { ...details, code } satisfies RegistrationRequest,
      }),
    );
  } catch (error) {
    if (errorCode(error) === "account_exists") return verifyCode(details.email, code);
    return failure(error);
  }
}

export function signInWithPassword(login: string, password: string): Promise<SignedInResult> {
  return attempt(async () =>
    signedIn(
      await webJson(WEB_API.authPassword, isSignedIn, {
        method: "POST",
        json: { login, password } satisfies PasswordSessionRequest,
        // Each try counts toward the limit: a refusal is shown, never sent again by itself.
        patient: false,
      }),
    ),
  );
}

/** Resets a forgotten password with an emailed code, ending every other session, and signs in. */
export function resetPassword(
  email: string,
  code: string,
  newPassword: string,
): Promise<SignedInResult> {
  return attempt(async () =>
    signedIn(
      await webJson(WEB_API.authReset, isSignedIn, {
        method: "POST",
        json: { email, code, new_password: newPassword } satisfies PasswordResetRequest,
        // Each try spends one of the code's attempts: a refusal is shown, never sent again.
        patient: false,
      }),
    ),
  );
}
