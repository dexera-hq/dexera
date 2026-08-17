import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { StatefulButton, type ButtonState } from "@/components/motion/button";
import { m } from "@/lib/i18n";

type AuthShellProps = {
  statement: string;
  caption: string;
  prompt: string;
  promptLink: string;
  promptHref: string;
  children: ReactNode;
};

export function AuthShell({
  statement,
  caption,
  prompt,
  promptLink,
  promptHref,
  children,
}: AuthShellProps) {
  return (
    <main className="min-h-dvh bg-[#f5f5f2] text-[#050505] lg:grid lg:grid-cols-[minmax(390px,42.36vw)_1fr]">
      <aside className="relative min-h-[300px] overflow-hidden bg-black text-[#f5f5f2] lg:min-h-dvh">
        <img
          src="/media/dexera-market-floor.png"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 size-full object-cover"
        />
        <div className="absolute inset-0 bg-black/60" />
        <Link
          to="/"
          className="absolute left-7 top-7 z-10 font-display text-[17px] font-semibold tracking-[0.16em] lg:left-16 lg:top-13 lg:text-[22px]"
        >
          DEXERA
        </Link>
        <div className="absolute bottom-8 left-7 right-7 z-10 lg:bottom-[9.5vh] lg:left-16 lg:right-16">
          <h2 className="max-w-[470px] font-display text-[clamp(2rem,3vw,2.75rem)] leading-[1.04] tracking-[-0.04em]">
            {statement}
          </h2>
          <p className="mt-5 hidden max-w-[420px] text-[14px] leading-relaxed text-white/75 sm:block lg:mt-24 lg:text-[15px]">
            {caption}
          </p>
        </div>
      </aside>

      <section className="flex min-h-[calc(100dvh-300px)] flex-col px-6 py-7 sm:px-12 lg:min-h-dvh lg:px-[6.7vw] lg:py-10">
        <div className="flex justify-end gap-2 text-[13px]">
          <span className="text-[#6d6d67]">{prompt}</span>
          <Link to={promptHref} className="font-semibold hover:underline">
            {promptLink}
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center py-12">{children}</div>
        <p className="text-center font-mono text-[9px] tracking-[0.06em] text-[#6d6d67]">
          {m.auth_secure_footer()}
        </p>
      </section>
    </main>
  );
}

export function AuthHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <header>
      <p className="font-mono text-[10px] font-semibold tracking-[0.14em] text-[#6d6d67]">
        {eyebrow}
      </p>
      <h1 className="mt-4 font-display text-[clamp(2.1rem,3vw,2.4rem)] font-semibold leading-none tracking-[-0.035em]">
        {title}
      </h1>
      <p className="mt-3 text-[14px] leading-relaxed text-[#6d6d67] sm:text-[15px]">
        {description}
      </p>
    </header>
  );
}

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4">
      <path
        fill="#4285f4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.31v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.09Z"
      />
      <path
        fill="#34a853"
        d="M12 23c2.97 0 5.46-.98 7.29-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.72 1.06a6.36 6.36 0 0 1-5.97-4.4H2.34V17A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#fbbc05"
        d="M6.03 14.23A6.6 6.6 0 0 1 5.69 12c0-.77.13-1.52.34-2.23V7H2.34A11 11 0 0 0 1 12c0 1.78.43 3.46 1.34 5l3.69-2.77Z"
      />
      <path
        fill="#ea4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.55 10.55 0 0 0 12 1a11 11 0 0 0-9.66 6l3.69 2.77A6.36 6.36 0 0 1 12 5.38Z"
      />
    </svg>
  );
}

export function GoogleAuthButton({
  disabled,
  onClick,
  state = "idle",
}: {
  disabled?: boolean;
  onClick: () => void;
  state?: ButtonState;
}) {
  return (
    <>
      <StatefulButton
        type="button"
        state={state}
        disabled={disabled}
        onClick={onClick}
        loadingText={m.auth_google_connecting()}
        errorText={m.auth_google_retry()}
        icon={<GoogleIcon />}
        className="h-14 w-full border border-[#d8d8d2] bg-white text-[14px] text-[#050505] hover:bg-white/70"
      >
        {m.auth_google_continue()}
      </StatefulButton>
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-[#d8d8d2]" />
        <span className="font-mono text-[9px] tracking-[0.1em] text-[#6d6d67]">
          {m.common_or()}
        </span>
        <span className="h-px flex-1 bg-[#d8d8d2]" />
      </div>
    </>
  );
}

export const authInputClassNames = {
  root: "gap-2",
  label: "px-0 font-mono text-[10px] font-medium tracking-[0.04em] text-[#050505]",
  field:
    "h-[58px] rounded-none border-[#d8d8d2] bg-white ring-0 focus-within:border-[#050505]/50 focus-within:ring-0",
  input: "px-[18px] text-[14px] text-[#050505] placeholder:text-[#6d6d67]/80",
  rightIcon: "text-[#6d6d67]",
  errorMessage: "px-0",
};
