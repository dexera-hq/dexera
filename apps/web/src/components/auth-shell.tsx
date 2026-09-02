import GoogleIcon from "@hugeicons/core-free-icons/GoogleIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { StatefulButton, type ButtonState } from "@/components/beui/button";
import { TextReveal } from "@/components/beui/text-reveal";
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
    <main className="grid h-dvh min-h-0 w-full grid-cols-1 overflow-hidden bg-background text-foreground lg:grid-cols-[44fr_56fr]">
      <aside
        data-testid="auth-visual"
        className="relative hidden min-h-0 overflow-hidden bg-[#151712] text-white lg:flex lg:flex-col lg:justify-between"
      >
        <img
          src="/media/dexera-market-floor.png"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 size-full object-cover object-center saturate-[0.72]"
        />
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(8,10,7,0.22)_0%,rgba(8,10,7,0.16)_38%,rgba(8,10,7,0.88)_100%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(8,10,7,0.36)_0%,transparent_58%)]" />
        <Link
          to="/"
          className="relative m-8 w-fit font-display text-xl font-semibold tracking-[0.16em] xl:m-10"
        >
          DEXERA
        </Link>
        <div className="relative m-8 max-w-lg xl:m-10">
          <TextReveal
            as="h2"
            text={statement}
            className="text-[clamp(2rem,3.25vw,3.75rem)] font-semibold leading-[0.96] tracking-[-0.045em]"
          />
          <p className="mt-5 max-w-md text-sm leading-relaxed text-white/72">{caption}</p>
        </div>
      </aside>

      <section className="grid h-full min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] bg-background px-5 py-5 sm:px-8 sm:py-6 lg:px-[clamp(2.5rem,5vw,5rem)] lg:py-8">
        <div className="flex min-w-0 items-center justify-between gap-4 text-xs sm:text-sm lg:justify-end">
          <Link
            to="/"
            className="shrink-0 font-display text-sm font-semibold tracking-[0.14em] lg:hidden"
          >
            DEXERA
          </Link>
          <div className="flex min-w-0 items-center justify-end gap-2">
            <span className="truncate text-muted-foreground">{prompt}</span>
            <Link to={promptHref} className="shrink-0 font-semibold hover:underline">
              {promptLink}
            </Link>
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 items-center justify-center py-2 lg:py-3">
          {children}
        </div>
        <p className="hidden text-center font-mono text-[10px] tracking-[0.08em] text-muted-foreground lg:block">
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
    <header className="space-y-2">
      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {eyebrow}
      </p>
      <TextReveal
        as="h1"
        text={title}
        split="word"
        className="text-3xl font-semibold leading-none tracking-[-0.04em] sm:text-4xl"
      />
      <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
    </header>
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
      <div className="flex items-center gap-3" aria-hidden="true">
        <hr className="flex-1 border-border" />
        <span className="font-mono text-[9px] tracking-[0.1em] text-muted-foreground">
          {m.common_or()}
        </span>
        <hr className="flex-1 border-border" />
      </div>
      <StatefulButton
        type="button"
        state={state}
        disabled={disabled}
        onClick={onClick}
        loadingText={m.auth_google_connecting()}
        successText={m.common_done()}
        errorText={m.auth_google_retry()}
        icon={<HugeiconsIcon icon={GoogleIcon} aria-hidden="true" className="size-4" />}
        variant="outline"
        size="lg"
        className="w-full"
      >
        {m.auth_google_continue()}
      </StatefulButton>
    </>
  );
}
