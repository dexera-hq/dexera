"use client";

import {
  AppleIcon,
  FingerprintPatternIcon,
  GithubIcon,
  GoogleIcon,
  Mail01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  AnimatePresence,
  animate,
  type MotionStyle,
  motion,
  type Transition,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type Variants,
} from "motion/react";
import type { ReactNode } from "react";
import {
  type FormEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { passwordProblem, usernameProblem } from "@/lib/credentials";
import { emailProblem } from "@/lib/email";
import { Button } from "../../button/button";
import { Input } from "../../input/input";
import { motionTokens } from "../../lib/motion-tokens";
import { OtpInput } from "../../otp-input/otp-input";
import { PasswordField } from "../../password-field/password-field";
import { SignupForm } from "../signup-form/signup-form";
import styles from "./login-centered.module.css";
import { type StepCustom, stepMotion } from "./login-motion";
import { PasskeySignupPreview, type PasskeySignupStep } from "./passkey-signup-preview";

type Step = "passkey" | "passkey-signup" | "password" | "email" | "code" | "done";
type Mode = "sign-in" | "sign-up";
type Provider = "Google" | "Apple" | "GitHub";
type PasskeyPhase = "idle" | "waiting" | "verified";
export type LoginMethod = "Passkey" | "Email code" | "Password" | Provider;
export type LoginMode = Mode;
/** Dexera: the sign-up field a failure concerns; without one it shows on the current step. */
export type LoginField = "email" | "username" | "password";
type FocusTarget = Step | { field: "username" | "password" };
/** Result of sending a code. A failure message is shown under the field it concerns. */
export type LoginCodeResult =
  | { ok: true; resendAfterSeconds?: number; expiresInSeconds?: number }
  | { ok: false; message: string; field?: LoginField; retryAfterSeconds?: number };
/**
 * Result of checking a code or a password. `account` is the name to show, and `created` says
 * whether this request created the account.
 */
export type LoginVerifyResult =
  | { ok: true; account: string; created: boolean }
  | { ok: false; message: string; field?: LoginField; retryAfterSeconds?: number };
/** Dexera: what sign up asks for besides the code. */
export type LoginRegistration = {
  email: string;
  username: string;
  /** Present when sign up asks for a password. */
  password?: string;
};
export interface LoginCenteredProps {
  /** The code the simulated email contains. Ignored when onRequestCode and onVerifyCode are set. */
  demoCode?: string;
  /** Fill the viewport (100dvh, no frame) when the block is the whole page. */
  fullScreen?: boolean;
  /** The account a simulated passkey or single sign-on resolves to. */
  demoEmail?: string;
  /** Legal links render only when set. */
  termsHref?: string;
  privacyHref?: string;
  /** Called once the simulated sign in or sign up succeeds. */
  onSignIn?: (email: string, method: LoginMethod, mode: Mode) => void;
  /**
   * Dexera: sends a real code. Without it the email step is simulated. When signing up with
   * `onRegister`, `username` is the name to check first.
   */
  onRequestCode?: (email: string, mode: Mode, username?: string) => Promise<LoginCodeResult>;
  /** Dexera: enables the password state, reached from the method chooser or email state. */
  onPasswordSignIn?: (login: string, password: string) => Promise<LoginVerifyResult>;
  /** Dexera: whether sign up with `onRegister` also asks for a password. */
  passwordSignUp?: boolean;
  /** Dexera: sign up asks for a username, and the code step creates the account. */
  onRegister?: (details: LoginRegistration, code: string) => Promise<LoginVerifyResult>;
  /** Dexera: verifies a real code. Without it the code step is simulated. */
  onVerifyCode?: (email: string, code: string, mode: Mode) => Promise<LoginVerifyResult>;
  /** Dexera: ends the real session before the card returns to the first step. */
  onSignOut?: () => Promise<boolean>;
  /** Dexera: opens on the signed-in step for an existing session. */
  initialAccount?: string;
  /** Dexera: show the method chooser. In a live flow, unimplemented methods never simulate success. */
  passkey?: boolean;
  /** Dexera: explicitly opt into the isolated UI-only passkey registration preview. */
  passkeySignupPreview?: boolean;
  /** Dexera: single sign-on buttons to show. */
  providers?: readonly Provider[];
  /** Dexera: the next step once signed in, such as a link into the app, shown above Sign out. */
  continueAction?: ReactNode;
  /** Dexera: product name used in headings, and the mark in the top bar. */
  productName?: string;
  brand?: ReactNode;
  /** Dexera: a page-owned photograph replaces the ring backdrop and enables the glass card. */
  background?: ReactNode;
  className?: string;
}

const RESEND_SECONDS = 30;
/** Dexera: provider marks come from the free Hugeicons set, like every other product icon. */
const allProviders: Provider[] = ["Google", "Apple", "GitHub"];
const providerIcons = { Google: GoogleIcon, Apple: AppleIcon, GitHub: GithubIcon };
const rings = Array.from({ length: 14 }, (_, index) => ({
  r: 224 + index * 60,
  k: 1 + index * 0.34,
  major: index % 3 === 2,
}));
/** Dexera: "10 minutes" for 600. */
const duration = (seconds: number) => {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
};

const swap = (reduce: boolean) => ({
  initial: reduce ? { opacity: 0 } : { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: reduce
    ? { opacity: 0, transition: { duration: 0 } }
    : {
        opacity: 0,
        y: -4,
        transition: { duration: motionTokens.duration.fast },
      },
  transition: (reduce
    ? { duration: motionTokens.duration.instant }
    : {
        duration: motionTokens.duration.standard,
        ease: [...motionTokens.ease.enter],
      }) as Transition,
});
/** Both header labels share one cell and cross-fade in place, so the switch never changes width when the mode flips. */
const labelState = (active: boolean, reduce: boolean) =>
  active
    ? { opacity: 1, y: 0 }
    : {
        opacity: 0,
        y: reduce ? 0 : -6,
      };
const labelTransition = (reduce: boolean): Transition =>
  reduce
    ? { duration: motionTokens.duration.instant }
    : {
        duration: motionTokens.duration.standard,
        ease: [...motionTokens.ease.enter],
      };
/** Seconds roll down while the timer runs and back up when a new code restarts it. */
const roll: Variants = {
  enter: (direction: number) => ({
    opacity: 0,
    y: `${-0.7 * direction}em`,
  }),
  center: { opacity: 1, y: 0 },
  exit: (direction: number) => ({
    opacity: 0,
    y: `${0.7 * direction}em`,
  }),
};

function RollingTime({ seconds, reduce }: { seconds: number; reduce: boolean }) {
  const [shown, setShown] = useState({ seconds, direction: 1 });
  if (shown.seconds !== seconds) setShown({ seconds, direction: seconds < shown.seconds ? 1 : -1 });
  const text = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const transition: Transition = reduce
    ? { duration: 0 }
    : {
        y: motionTokens.spring.snappy,
        opacity: { duration: motionTokens.duration.fast },
      };
  return (
    <span className={styles.time}>
      {text.split("").map((character, index) => (
        <span key={index} className={styles.timeColumn}>
          <AnimatePresence initial={false} mode="popLayout" custom={shown.direction}>
            <motion.span
              key={character}
              custom={shown.direction}
              variants={roll}
              initial="enter"
              animate="center"
              exit="exit"
              transition={transition}
            >
              {character}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

/** Two rings leave the fingerprint while the device is asked, then stop on their own. */
function PasskeyPulse({ reduce }: { reduce: boolean }) {
  return (
    <span className={styles.pulse}>
      {!reduce &&
        [0, 1].map((index) => (
          <motion.span
            key={index}
            className={styles.pulseRing}
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: [0.7, 2.1], opacity: [0.6, 0] }}
            transition={{
              duration: 1.2,
              ease: [...motionTokens.ease.standard],
              delay: index * 0.6,
            }}
          />
        ))}
      <HugeiconsIcon
        icon={FingerprintPatternIcon}
        size={16}
        strokeWidth={1.75}
        aria-hidden="true"
      />
    </span>
  );
}

/** The card follows its content on a spring only while the view changes; otherwise it stays auto, so field messages open without lag. */
function useViewHeight(view: string, reduce: boolean) {
  const track = useRef<HTMLDivElement>(null);
  const height = useMotionValue<number | "auto">("auto");
  const measured = useRef(0);
  const gliding = useRef(false);
  const lastView = useRef(view);
  const glide = useCallback(
    (to: number) => {
      gliding.current = true;
      animate(height, to, {
        ...motionTokens.spring.smooth,
        onComplete: () => {
          gliding.current = false;
          height.jump("auto");
        },
      });
    },
    [height],
  );
  useEffect(() => {
    const node = track.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      measured.current = entry.borderBoxSize?.[0]?.blockSize ?? node.offsetHeight;
      if (gliding.current) glide(measured.current);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [glide]);
  useLayoutEffect(() => {
    if (lastView.current === view) return;
    lastView.current = view;
    const current = height.get();
    const from = typeof current === "number" ? current : measured.current;
    const to = track.current?.offsetHeight ?? 0;
    if (reduce || !from || !to) {
      gliding.current = false;
      height.jump("auto");
      return;
    }
    if (current === "auto") height.jump(from);
    glide(to);
  }, [view, reduce, height, glide]);
  return { track, height };
}

/** Pointer drift for the line backdrop: fine pointers with hover only, never under reduced motion. */
function useDrift(reduce: boolean) {
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const x = useSpring(pointerX, { visualDuration: 0.9, bounce: 0 });
  const y = useSpring(pointerY, { visualDuration: 0.9, bounce: 0 });
  const dx = useTransform(x, (value) => `${value.toFixed(2)}px`);
  const dy = useTransform(y, (value) => `${value.toFixed(2)}px`);
  const canHover = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(hover: hover) and (pointer: fine)");
    const sync = () => {
      canHover.current = query.matches;
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (reduce || !canHover.current || event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    pointerX.set(((event.clientX - box.left) / box.width - 0.5) * -2);
    pointerY.set(((event.clientY - box.top) / box.height - 0.5) * -2);
  };
  const onPointerLeave = () => {
    pointerX.set(0);
    pointerY.set(0);
  };
  return {
    style: { "--dx": dx, "--dy": dy } as MotionStyle,
    onPointerMove,
    onPointerLeave,
  };
}

export function LoginCentered({
  demoCode = "482913",
  fullScreen = false,
  demoEmail = "maya@northwind.studio",
  termsHref,
  privacyHref,
  onSignIn,
  onRequestCode,
  onVerifyCode,
  onPasswordSignIn,
  onRegister,
  passwordSignUp = true,
  onSignOut,
  initialAccount,
  continueAction,
  passkey: passkeyEnabled = true,
  passkeySignupPreview = false,
  providers = allProviders,
  productName = "Arc",
  brand,
  background,
  className,
}: LoginCenteredProps) {
  const reduce = !!useReducedMotion();
  const firstStep: Step = passkeyEnabled ? "passkey" : onPasswordSignIn ? "password" : "email";
  const [step, setStep] = useState<Step>(initialAccount ? "done" : firstStep);
  const [signupStep, setSignupStep] = useState<PasskeySignupStep>("username");
  const [mode, setMode] = useState<Mode>("sign-in");
  const [direction, setDirection] = useState(1);
  const [passkey, setPasskey] = useState<PasskeyPhase>("idle");
  const [busy, setBusy] = useState<null | "email" | "code" | "password" | "signOut" | Provider>(
    null,
  );
  const [verified, setVerified] = useState(false);
  const [email, setEmail] = useState("");
  // Dexera: the username or address on the password step, and sign up's username and password.
  const [login, setLogin] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<LoginField, string>>>({});
  const [touched, setTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [resendIn, setResendIn] = useState(RESEND_SECONDS);
  const [expiresIn, setExpiresIn] = useState<number | undefined>();
  const [account, setAccount] = useState(initialAccount ?? demoEmail);
  const [method, setMethod] = useState<LoginMethod>(initialAccount ? "Email code" : "Passkey");
  const [requestError, setRequestError] = useState("");
  const [methodError, setMethodError] = useState("");
  const [created, setCreated] = useState(false);
  const live = !!onRequestCode && !!onVerifyCode;
  const [status, setStatus] = useState("");
  const passkeyRef = useRef<HTMLButtonElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const loginRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<FocusTarget | null>(null);
  const timers = useRef<number[]>([]);
  /** Dexera: bumped by settle(), so a reply to a request made before is ignored. */
  const generation = useRef(0);
  const view =
    step === "passkey-signup"
      ? `signup-${signupStep}`
      : step === "email" || step === "passkey"
        ? `${step}-${mode}`
        : step;
  const { track, height } = useViewHeight(view, reduce);
  const drift = useDrift(reduce);
  const changeSignupStep = useCallback((next: PasskeySignupStep, towards: number) => {
    setDirection(towards);
    setSignupStep(next);
  }, []);

  // Dexera: one email rule, shared with the waitlist form.
  const emailError =
    ((touched || attempted) && emailProblem(email)) || fieldErrors.email || requestError;
  const custom: StepCustom = { direction, reduce };
  const signingUp = mode === "sign-up";
  // Dexera: sign up asks for a username, and unless turned off a password, when it can create the account.
  const registering = signingUp && !!onRegister;
  const askPassword = registering && passwordSignUp;
  const usernameError = (attempted && usernameProblem(username)) || fieldErrors.username;
  const newPasswordError = (attempted && passwordProblem(password)) || fieldErrors.password;
  const loginError = attempted && !login.trim() ? "Enter your username or email." : undefined;
  const signInPasswordError =
    (attempted && !password ? "Enter your password." : undefined) || fieldErrors.password;

  useEffect(() => {
    const pending = timers;
    return () => pending.current.forEach(window.clearTimeout);
  }, []);
  // Dexera: a message about a limit leaves when the limit ends. Nothing is turned off meanwhile:
  // another address, login or method may still work.
  const [limitedUntil, setLimitedUntil] = useState<number | null>(null);
  useEffect(() => {
    if (limitedUntil === null) return;
    const timer = window.setTimeout(
      () => {
        setLimitedUntil(null);
        setRequestError("");
        setFieldErrors({});
        setCodeError("");
        setStatus("You can try again now");
      },
      Math.max(0, limitedUntil - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [limitedUntil]);
  const limited = (result: { retryAfterSeconds?: number }) =>
    setLimitedUntil(result.retryAfterSeconds ? Date.now() + result.retryAfterSeconds * 1000 : null);
  useEffect(() => {
    if (step !== "code" || resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [step, resendIn]);
  useEffect(() => {
    const target = focusNext.current;
    focusNext.current = null;
    if (target && typeof target === "object") {
      (target.field === "username" ? usernameRef : passwordRef).current?.focus();
      return;
    }
    if (target === "passkey") passkeyRef.current?.focus();
    if (target === "email") (registering ? usernameRef : emailRef).current?.focus();
    if (target === "password") loginRef.current?.focus();
    if (target === "done") doneRef.current?.focus();
  }, [view, registering]);

  function later(run: () => void, ms: number) {
    timers.current.push(window.setTimeout(run, ms));
  }
  /** Any new direction cancels whatever the previous one was still waiting on. */
  function settle() {
    generation.current += 1;
    timers.current.forEach(window.clearTimeout);
    timers.current = [];
    setBusy(null);
    setVerified(false);
    setMethodError("");
  }
  function go(
    next: Step,
    towards: number,
    focus: FocusTarget | null = next === "code" ? null : next,
  ) {
    focusNext.current = focus;
    setDirection(towards);
    if (next === "passkey") setPasskey("idle");
    setStep(next);
  }
  const focusCode = () => codeRef.current?.querySelector("input")?.focus();
  /** Dexera: runs `then` with the reply only if nothing changed direction meanwhile. */
  function whenCurrent<T>(reply: Promise<T>, then: (value: T) => void) {
    const sent = generation.current;
    void reply.then((value) => {
      if (generation.current === sent) then(value);
    });
  }

  function complete(address: string, how: LoginMethod, isNew = signingUp) {
    settle();
    setAccount(address);
    setMethod(how);
    setCreated(isNew);
    setPassword("");
    go("done", 1);
    setStatus(
      `${isNew ? "Account created" : "Signed in"} with ${how === "Email code" ? "an email code" : how === "Passkey" ? "a passkey" : how === "Password" ? "a password" : how}`,
    );
    onSignIn?.(address, how, mode);
  }

  function startPasskey() {
    if (passkey !== "idle" || busy) return;
    if (signingUp && passkeySignupPreview) {
      settle();
      setSignupStep("username");
      go("passkey-signup", 1, null);
      setStatus("Choose your username. This is an interactive preview.");
      return;
    }
    // Dexera: the public block's simulation must never authenticate the live application.
    if (live) {
      setMethodError("Passkeys are not available yet. Use email instead.");
      return;
    }
    setPasskey("waiting");
    setStatus("Waiting for your passkey");
    later(() => {
      setPasskey("verified");
      setStatus("Passkey verified");
      later(() => complete(demoEmail, "Passkey"), 640);
    }, 1700);
  }

  function cancelPasskey() {
    settle();
    setPasskey("idle");
    setStatus("Passkey request canceled");
    passkeyRef.current?.focus();
  }

  function switchToEmail() {
    if (passkey === "verified" || busy) return;
    settle();
    setPasskey("idle");
    setAttempted(false);
    go("email", 1);
    setStatus("We will email you a sign in code");
  }

  function signInWith(provider: Provider) {
    if (busy || passkey !== "idle") return;
    if (live) {
      setMethodError(`${provider} sign-in is not available yet. Use email instead.`);
      return;
    }
    setBusy(provider);
    setStatus(`Opening ${provider}`);
    later(() => complete(demoEmail, provider), 900);
  }

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setAttempted(true);
    setFieldErrors({});
    if (registering && usernameProblem(username)) {
      usernameRef.current?.focus();
      return;
    }
    if (emailProblem(email)) {
      emailRef.current?.focus();
      return;
    }
    if (askPassword && passwordProblem(password)) {
      passwordRef.current?.focus();
      return;
    }
    setBusy("email");
    setRequestError("");
    setStatus("Sending a code");
    const address = email.trim().toLowerCase();
    const sent = (resendAfter = RESEND_SECONDS, expiresAfter?: number) => {
      setBusy(null);
      setAccount(address);
      setCode("");
      setCodeError("");
      setResendIn(resendAfter);
      setExpiresIn(expiresAfter);
      go("code", 1);
      setStatus(`Code sent to ${address}`);
    };
    if (!onRequestCode) {
      later(() => sent(), 800);
      return;
    }
    const request = registering
      ? onRequestCode(address, mode, username.trim())
      : onRequestCode(address, mode);
    whenCurrent(request, (result) => {
      if (result.ok) {
        sent(result.resendAfterSeconds, result.expiresInSeconds);
        return;
      }
      setBusy(null);
      limited(result);
      setStatus(result.message);
      if (registering && result.field && result.field !== "email") {
        setFieldErrors({ [result.field]: result.message });
        (result.field === "username" ? usernameRef : passwordRef).current?.focus();
        return;
      }
      setRequestError(result.message);
      emailRef.current?.focus();
    });
  }

  /** Dexera: signs in with a username or address and a password. */
  function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !onPasswordSignIn) return;
    setAttempted(true);
    setFieldErrors({});
    if (!login.trim()) {
      loginRef.current?.focus();
      return;
    }
    if (!password) {
      passwordRef.current?.focus();
      return;
    }
    setBusy("password");
    setStatus("Signing in");
    whenCurrent(onPasswordSignIn(login.trim(), password), (result) => {
      if (result.ok) {
        complete(result.account, "Password", result.created);
        return;
      }
      setBusy(null);
      limited(result);
      setFieldErrors({ password: result.message });
      setStatus(result.message);
      passwordRef.current?.focus();
    });
  }

  /** Dexera: between the password step and the email code step. */
  function switchSignIn(to: "password" | "email") {
    if (busy) return;
    settle();
    setAttempted(false);
    setRequestError("");
    setFieldErrors({});
    go(to, to === "email" ? 1 : -1);
    setStatus(to === "email" ? "We will email you a sign in code" : "Sign in with your password");
  }

  function verify(value: string) {
    if (busy || verified) return;
    if (value.length < 6) {
      setCodeError("Enter all 6 digits.");
      focusCode();
      return;
    }
    setBusy("code");
    setStatus("Checking code");
    const rejected = (message: string, retryAfterSeconds?: number) => {
      setBusy(null);
      limited(retryAfterSeconds ? { retryAfterSeconds } : {});
      // Dexera: a limit says nothing about the code, which stays.
      if (!retryAfterSeconds) setCode("");
      setCodeError(message);
      setStatus(message);
      focusCode();
    };
    const accepted = (address: string, isNew: boolean) => {
      setBusy(null);
      setVerified(true);
      setStatus("Code verified");
      later(() => complete(address, "Email code", isNew), 600);
    };
    // Dexera: a username or password refused at the last step goes back to the form.
    const refusedField = (field: "username" | "password", message: string) => {
      settle();
      limited({});
      setFieldErrors({ [field]: message });
      setStatus(message);
      // Dexera: focus after React commits the restored form, not on a timer before it mounts.
      go("email", -1, { field });
    };
    if (registering && onRegister) {
      const details = {
        email: account,
        username: username.trim(),
        ...(askPassword && { password }),
      };
      whenCurrent(onRegister(details, value), (result) => {
        if (result.ok) accepted(result.account, result.created);
        else if (result.field === "username" || (askPassword && result.field === "password"))
          refusedField(result.field, result.message);
        else rejected(result.message, result.retryAfterSeconds);
      });
      return;
    }
    if (!live || !onVerifyCode) {
      later(
        () =>
          value === demoCode
            ? accepted(account, signingUp)
            : rejected("That code didn't match. Check the latest email and try again."),
        700,
      );
      return;
    }
    whenCurrent(onVerifyCode(account, value, mode), (result) =>
      result.ok
        ? accepted(result.account, result.created)
        : rejected(result.message, result.retryAfterSeconds),
    );
  }

  function changeCode(value: string) {
    if (busy || verified) return;
    setCode(value);
    if (codeError && value) setCodeError("");
    if (value.length === 6) verify(value);
  }

  function resend() {
    if (busy || verified || resendIn > 0) return;
    setCode("");
    setCodeError("");
    if (!onRequestCode) {
      setResendIn(RESEND_SECONDS);
      setStatus("New code sent");
      focusCode();
      return;
    }
    setBusy("email");
    setStatus("Sending a new code");
    whenCurrent(onRequestCode(account, mode), (result) => {
      setBusy(null);
      if (result.ok) {
        setResendIn(result.resendAfterSeconds ?? RESEND_SECONDS);
        setExpiresIn(result.expiresInSeconds);
        setStatus("New code sent");
      } else {
        limited(result);
        // Dexera: the resend button counts a limit down, as it does the wait between codes.
        if (result.retryAfterSeconds) setResendIn(result.retryAfterSeconds);
        setCodeError(result.message);
        setStatus(result.message);
      }
      focusCode();
    });
  }

  function changeEmail() {
    settle();
    setAttempted(false);
    setRequestError("");
    setFieldErrors({});
    go("email", -1);
    setStatus(registering ? "Edit your details" : "Edit your email");
  }

  function switchToPasskey() {
    settle();
    go("passkey", -1);
    setStatus(signingUp ? "Choose how to create your account" : "Choose how to sign in");
  }

  function switchMode() {
    settle();
    setAttempted(false);
    setRequestError("");
    setFieldErrors({});
    setPassword("");
    setCode("");
    if (signingUp) {
      setMode("sign-in");
      go(firstStep, -1);
      setStatus("Sign in to your account");
      return;
    }
    setMode("sign-up");
    go(passkeyEnabled ? "passkey" : "email", 1);
    setStatus("Choose how to create your account");
  }

  function reset() {
    settle();
    setEmail("");
    setLogin("");
    setUsername("");
    setPassword("");
    setFieldErrors({});
    setTouched(false);
    setAttempted(false);
    setRequestError("");
    setCode("");
    setMode("sign-in");
    go(firstStep, -1);
    setStatus("Signed out");
  }

  function signOut() {
    if (busy) return;
    if (!onSignOut) {
      reset();
      return;
    }
    setBusy("signOut");
    setMethodError("");
    setStatus("Signing out");
    void onSignOut().then((done) => {
      if (done) {
        reset();
        return;
      }
      setBusy(null);
      const message = "We couldn't sign you out. Try again.";
      setMethodError(message);
      setStatus(message);
    });
  }

  function openLegal(href: string, label: string) {
    return (event: { preventDefault: () => void }) => {
      if (!href.startsWith("#")) return;
      event.preventDefault();
      setStatus(`${label} opens here in your app (demo)`);
    };
  }

  const passkeyLabel =
    passkey === "waiting" ? (
      <>
        <PasskeyPulse reduce={reduce} />
        Waiting for your device
      </>
    ) : passkey === "verified" ? (
      <>
        <HugeiconsIcon icon={Tick02Icon} size={16} strokeWidth={2} aria-hidden="true" />
        Passkey verified
      </>
    ) : (
      <>
        <HugeiconsIcon
          icon={FingerprintPatternIcon}
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        {signingUp ? "Sign up with passkey" : "Sign in with passkey"}
      </>
    );
  const ssoButtons = providers.length > 0 && (
    <div className={styles.sso} role="group" aria-label="Single sign-on">
      {providers.map((provider) => (
        <Button
          key={provider}
          type="button"
          variant="secondary"
          className={styles.ssoButton}
          aria-label={`Continue with ${provider}`}
          aria-disabled={passkey !== "idle" || (!!busy && busy !== provider) || undefined}
          loading={busy === provider}
          onClick={() => signInWith(provider)}
        >
          <HugeiconsIcon
            icon={providerIcons[provider]}
            size={16}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          {provider}
        </Button>
      ))}
    </div>
  );

  return (
    <section
      className={[
        styles.screen,
        fullScreen ? styles.fullScreen : "",
        background ? styles.photographic : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      aria-label={signingUp ? "Create an account" : "Sign in"}
      onPointerMove={background ? undefined : drift.onPointerMove}
      onPointerLeave={background ? undefined : drift.onPointerLeave}
    >
      {background ? (
        <div className={styles.photoBackdrop} aria-hidden="true">
          {background}
        </div>
      ) : (
        <motion.div className={styles.backdrop} style={drift.style} aria-hidden="true">
          <svg className={styles.lines}>
            <svg x="50%" y="50%" overflow="visible">
              <line className={styles.axis} x1="-2400" x2="2400" y1="0" y2="0" />
              <line className={styles.axis} x1="0" x2="0" y1="-2400" y2="2400" />
              {rings.map((ring) => (
                <circle
                  key={ring.r}
                  className={ring.major ? `${styles.ring} ${styles.ringMajor}` : styles.ring}
                  r={ring.r}
                  cx="0"
                  cy="0"
                  style={{ "--k": ring.k }}
                />
              ))}
            </svg>
          </svg>
        </motion.div>
      )}

      <header className={styles.bar}>
        {brand ?? (
          <span className={styles.mark}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path
                d="M3 15a7 7 0 0 1 14 0"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <circle cx="10" cy="15" r="1.75" fill="currentColor" />
            </svg>
            {productName}
          </span>
        )}
        {step !== "done" && (
          <p className={styles.switch}>
            <span className={styles.switchPrompt}>
              {(["sign-in", "sign-up"] as const).map((option) => (
                <motion.span
                  key={option}
                  aria-hidden={option !== mode || undefined}
                  initial={false}
                  animate={labelState(option === mode, reduce)}
                  transition={labelTransition(reduce)}
                >
                  {option === "sign-up" ? "Have an account?" : "No account?"}
                </motion.span>
              ))}
            </span>
            <button
              type="button"
              className={styles.switchButton}
              aria-label={signingUp ? "Sign in" : "Sign up"}
              onClick={switchMode}
            >
              {(["sign-in", "sign-up"] as const).map((option) => (
                <motion.span
                  key={option}
                  aria-hidden="true"
                  initial={false}
                  animate={labelState(option === mode, reduce)}
                  transition={labelTransition(reduce)}
                >
                  {option === "sign-up" ? "Sign in" : "Sign up"}
                </motion.span>
              ))}
            </button>
          </p>
        )}
      </header>

      <main className={styles.stage}>
        <div className={styles.card} data-signup={(registering && step === "email") || undefined}>
          <motion.div className={styles.viewport} style={{ height }}>
            <div ref={track} className={styles.track}>
              <AnimatePresence mode="popLayout" initial={false} custom={custom}>
                {step === "passkey" && (
                  <motion.div
                    key="passkey"
                    className={styles.step}
                    custom={custom}
                    variants={stepMotion}
                    initial="enter"
                    animate="center"
                    exit="exit"
                  >
                    <div className={styles.heading}>
                      <h1>{signingUp ? "Create your account" : `Sign in to ${productName}`}</h1>
                      <p>
                        {signingUp
                          ? "Choose how you would like to create your account."
                          : "Use the passkey saved on this device. No password needed."}
                      </p>
                    </div>
                    <div className={styles.actions}>
                      <Button
                        ref={passkeyRef}
                        type="button"
                        className={styles.wide}
                        aria-busy={passkey === "waiting" || undefined}
                        aria-disabled={passkey !== "idle" || !!busy || undefined}
                        onClick={startPasskey}
                      >
                        {passkeyLabel}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        className={styles.wide}
                        aria-disabled={passkey === "verified" || !!busy || undefined}
                        onClick={passkey === "waiting" ? cancelPasskey : switchToEmail}
                      >
                        {passkey === "waiting" ? (
                          "Cancel"
                        ) : (
                          <>
                            <HugeiconsIcon
                              icon={Mail01Icon}
                              size={16}
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            Use email instead
                          </>
                        )}
                      </Button>
                    </div>
                    {ssoButtons && (
                      <>
                        <div className={styles.divider}>or</div>
                        {ssoButtons}
                      </>
                    )}
                    {!signingUp && onPasswordSignIn && (
                      <button
                        type="button"
                        className={styles.textButton}
                        onClick={() => switchSignIn("password")}
                      >
                        Use your password instead
                      </button>
                    )}
                    {methodError && (
                      <p className={styles.methodError} role="alert">
                        {methodError}
                      </p>
                    )}
                  </motion.div>
                )}

                {step === "password" && (
                  <motion.div
                    key="password"
                    className={styles.step}
                    custom={custom}
                    variants={stepMotion}
                    initial="enter"
                    animate="center"
                    exit="exit"
                  >
                    <div className={styles.heading}>
                      <h1>Sign in to {productName}</h1>
                      <p>Use your username or email and your password.</p>
                    </div>
                    <form
                      className={styles.form}
                      onSubmit={submitPassword}
                      noValidate
                      aria-busy={busy === "password"}
                    >
                      <Input
                        ref={loginRef}
                        label="Username or email"
                        name="username"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={login}
                        readOnly={busy === "password"}
                        error={loginError}
                        onChange={(event) => setLogin(event.target.value)}
                      />
                      <PasswordField
                        ref={passwordRef}
                        label="Password"
                        name="password"
                        autoComplete="current-password"
                        value={password}
                        readOnly={busy === "password"}
                        error={signInPasswordError}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          if (fieldErrors.password) setFieldErrors({});
                        }}
                      />
                      <Button type="submit" className={styles.wide} loading={busy === "password"}>
                        Sign in
                      </Button>
                    </form>
                    <button
                      type="button"
                      className={styles.textButton}
                      onClick={() => switchSignIn("email")}
                    >
                      <HugeiconsIcon
                        icon={Mail01Icon}
                        size={14}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      Email me a code instead
                    </button>
                    {passkeyEnabled && (
                      <button type="button" className={styles.textButton} onClick={switchToPasskey}>
                        Other sign-in options
                      </button>
                    )}
                  </motion.div>
                )}

                {step === "passkey-signup" && (
                  <motion.div
                    key="passkey-signup"
                    custom={custom}
                    variants={stepMotion}
                    initial="enter"
                    animate="center"
                    exit="exit"
                  >
                    <PasskeySignupPreview
                      step={signupStep}
                      custom={custom}
                      productName={productName}
                      onStepChange={changeSignupStep}
                      onExit={switchToPasskey}
                      onReturnToSignIn={switchMode}
                    />
                  </motion.div>
                )}

                {step === "email" && (
                  <motion.div
                    key={`email-${mode}`}
                    className={registering ? undefined : styles.step}
                    custom={custom}
                    variants={stepMotion}
                    initial="enter"
                    animate="center"
                    exit="exit"
                  >
                    {registering ? (
                      <SignupForm
                        value={{ username, email, password }}
                        errors={{
                          username: usernameError || undefined,
                          email: emailError || undefined,
                          password: newPasswordError || undefined,
                        }}
                        inputRefs={{
                          username: usernameRef,
                          email: emailRef,
                          password: passwordRef,
                        }}
                        submitting={busy === "email"}
                        askPassword={askPassword}
                        onSubmit={submitEmail}
                        onEmailBlur={() => {
                          if (email.trim()) setTouched(true);
                        }}
                        onChange={(field, value) => {
                          if (field === "email") {
                            setEmail(value);
                            setRequestError("");
                          }
                          if (field === "username") setUsername(value);
                          if (field === "password") setPassword(value);
                          setFieldErrors((current) => ({ ...current, [field]: "" }));
                        }}
                      />
                    ) : (
                      <>
                        <div className={styles.heading}>
                          <h1>
                            {signingUp
                              ? "Create your account"
                              : passkeyEnabled || onPasswordSignIn
                                ? "Sign in with email"
                                : `Sign in to ${productName}`}
                          </h1>
                          <p>We will send a 6 digit code to your inbox.</p>
                        </div>
                        <form
                          className={styles.form}
                          onSubmit={submitEmail}
                          noValidate
                          aria-busy={busy === "email"}
                        >
                          <Input
                            ref={emailRef}
                            label="Email"
                            type="email"
                            name="email"
                            inputMode="email"
                            autoComplete="email"
                            autoCapitalize="none"
                            spellCheck={false}
                            placeholder="name@example.com"
                            value={email}
                            readOnly={busy === "email"}
                            error={emailError}
                            onChange={(event) => {
                              setEmail(event.target.value);
                              setRequestError("");
                              setFieldErrors((current) => ({ ...current, email: "" }));
                            }}
                            onBlur={() => {
                              if (email.trim()) setTouched(true);
                            }}
                          />
                          <Button type="submit" className={styles.wide} loading={busy === "email"}>
                            {signingUp ? "Create account" : "Send code"}
                          </Button>
                        </form>
                        {!signingUp && onPasswordSignIn && (
                          <button
                            type="button"
                            className={styles.textButton}
                            onClick={() => switchSignIn("password")}
                          >
                            Use your password instead
                          </button>
                        )}
                        {!signingUp && passkeyEnabled && (
                          <button
                            type="button"
                            className={styles.textButton}
                            onClick={switchToPasskey}
                          >
                            <HugeiconsIcon
                              icon={FingerprintPatternIcon}
                              size={14}
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            Use a passkey instead
                          </button>
                        )}
                        {!passkeyEnabled && !onPasswordSignIn && ssoButtons && (
                          <>
                            <div className={styles.divider}>or</div>
                            {ssoButtons}
                          </>
                        )}
                      </>
                    )}
                    {registering && passkeyEnabled && (
                      <button
                        type="button"
                        className={`${styles.textButton} ${styles.signupBack}`}
                        onClick={switchToPasskey}
                      >
                        Other sign-up options
                      </button>
                    )}
                  </motion.div>
                )}

                {step === "code" && (
                  <motion.div
                    key="code"
                    className={styles.step}
                    custom={custom}
                    variants={stepMotion}
                    initial="enter"
                    animate="center"
                    exit="exit"
                  >
                    <div className={styles.heading}>
                      <h1>Check your email</h1>
                      <p>
                        Enter the code sent to <span className={styles.address}>{account}</span>.{" "}
                        <button type="button" className={styles.inlineButton} onClick={changeEmail}>
                          Change
                        </button>
                      </p>
                    </div>
                    <form
                      className={styles.form}
                      onSubmit={(event) => {
                        event.preventDefault();
                        verify(code);
                      }}
                      noValidate
                    >
                      <div ref={codeRef}>
                        <OtpInput
                          label="Verification code"
                          description={
                            !live
                              ? `Demo code: ${demoCode}`
                              : expiresIn
                                ? `The code expires in ${duration(expiresIn)}.`
                                : undefined
                          }
                          value={code}
                          onChange={changeCode}
                          error={codeError}
                          autoFocus
                        />
                      </div>
                      <Button
                        type="submit"
                        className={styles.wide}
                        loading={busy === "code"}
                        aria-disabled={verified || undefined}
                      >
                        {verified ? (
                          <>
                            <HugeiconsIcon
                              icon={Tick02Icon}
                              size={16}
                              strokeWidth={2}
                              aria-hidden="true"
                            />
                            Verified
                          </>
                        ) : signingUp ? (
                          "Verify and create account"
                        ) : (
                          "Verify"
                        )}
                      </Button>
                    </form>
                    <button
                      type="button"
                      className={styles.textButton}
                      aria-disabled={resendIn > 0 || verified || !!busy || undefined}
                      aria-label={
                        resendIn > 0
                          ? `Resend code, available in ${resendIn} seconds`
                          : "Resend code"
                      }
                      onClick={resend}
                    >
                      <AnimatePresence mode="popLayout" initial={false}>
                        <motion.span
                          key={resendIn > 0 ? "wait" : "ready"}
                          className={styles.resendLabel}
                          {...swap(reduce)}
                        >
                          {resendIn > 0 ? (
                            <>
                              Resend code in <RollingTime seconds={resendIn} reduce={reduce} />
                            </>
                          ) : (
                            "Resend code"
                          )}
                        </motion.span>
                      </AnimatePresence>
                    </button>
                  </motion.div>
                )}

                {step === "done" && (
                  <motion.div
                    key="done"
                    className={styles.step}
                    custom={custom}
                    variants={stepMotion}
                    initial="enter"
                    animate="center"
                    exit="exit"
                  >
                    <svg className={styles.success} viewBox="0 0 48 48" aria-hidden="true">
                      <g transform="rotate(-90 24 24)">
                        <motion.circle
                          cx="24"
                          cy="24"
                          r="22.25"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          initial={reduce ? false : { pathLength: 0, opacity: 0 }}
                          animate={{ pathLength: 1, opacity: 1 }}
                          transition={{
                            pathLength: {
                              duration: motionTokens.duration.considered,
                              ease: [...motionTokens.ease.inOut],
                              delay: 0.16,
                            },
                            opacity: {
                              duration: motionTokens.duration.instant,
                              delay: 0.16,
                            },
                          }}
                        />
                      </g>
                      <motion.path
                        d="M15.5 24.5l5.5 5.5 11.5-12"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        initial={reduce ? false : { pathLength: 0, opacity: 0 }}
                        animate={{ pathLength: 1, opacity: 1 }}
                        transition={{
                          pathLength: {
                            duration: motionTokens.duration.standard + 0.08,
                            ease: [...motionTokens.ease.enter],
                            delay: 0.52,
                          },
                          opacity: {
                            duration: motionTokens.duration.instant,
                            delay: 0.52,
                          },
                        }}
                      />
                    </svg>
                    <div className={styles.heading}>
                      <h1 ref={doneRef} tabIndex={-1}>
                        {created ? `Welcome to ${productName}` : "Welcome back"}
                      </h1>
                      {created ? (
                        <p>Your account is ready.</p>
                      ) : (
                        <p>
                          You are signed in as <span className={styles.address}>{account}</span>.
                        </p>
                      )}
                    </div>
                    <dl className={styles.details}>
                      <div>
                        <dt>Method</dt>
                        <dd>{method}</dd>
                      </div>
                      <div>
                        <dt>This device</dt>
                        <dd>Remembered for 30 days</dd>
                      </div>
                    </dl>
                    {continueAction}
                    <Button
                      type="button"
                      variant="secondary"
                      className={styles.wide}
                      loading={busy === "signOut"}
                      onClick={signOut}
                    >
                      Sign out
                    </Button>
                    {methodError && (
                      <p className={styles.methodError} role="alert">
                        {methodError}
                      </p>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      </main>

      <footer className={styles.foot}>
        <p className={styles.srOnly} role="status" aria-live="polite">
          {status}
        </p>
        {(termsHref || privacyHref) && (
          <nav className={styles.legal} aria-label="Legal">
            {termsHref && (
              <a href={termsHref} onClick={openLegal(termsHref, "Terms")}>
                Terms
              </a>
            )}
            {privacyHref && (
              <a href={privacyHref} onClick={openLegal(privacyHref, "Privacy policy")}>
                Privacy
              </a>
            )}
          </nav>
        )}
      </footer>
    </section>
  );
}

export default LoginCentered;
