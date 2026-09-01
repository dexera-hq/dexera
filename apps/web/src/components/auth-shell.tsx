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
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-background px-5 py-10 text-foreground">
      <img
        src="/media/dexera-market-floor.png"
        alt=""
        aria-hidden="true"
        className="absolute inset-0 size-full object-cover"
      />
      <div className="absolute inset-0 bg-background/80 backdrop-blur-md" />
      <div className="relative grid w-full max-w-5xl overflow-hidden rounded-[2rem] border border-border bg-card/95 shadow-2xl backdrop-blur-xl lg:grid-cols-[0.9fr_1.1fr]">
        <aside className="relative hidden min-h-[680px] overflow-hidden bg-foreground p-10 text-background lg:flex lg:flex-col lg:justify-between">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,color-mix(in_oklab,var(--color-primary)_45%,transparent),transparent_55%)]" />
          <Link to="/" className="relative font-display text-xl font-semibold tracking-[0.16em]">
            DEXERA
          </Link>
          <div className="relative">
            <TextReveal
              as="h2"
              text={statement}
              className="max-w-md text-4xl font-semibold leading-tight tracking-[-0.04em]"
            />
            <p className="mt-6 max-w-sm text-sm leading-relaxed text-background/70">{caption}</p>
          </div>
        </aside>

        <section className="flex min-h-[640px] flex-col p-6 sm:p-10 lg:p-12">
          <div className="flex justify-end gap-2 text-sm">
            <span className="text-muted-foreground">{prompt}</span>
            <Link to={promptHref} className="font-semibold hover:underline">
              {promptLink}
            </Link>
          </div>
          <div className="flex flex-1 items-center justify-center py-10">{children}</div>
          <p className="text-center font-mono text-[10px] tracking-[0.08em] text-muted-foreground">
            {m.auth_secure_footer()}
          </p>
        </section>
      </div>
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
    <header className="space-y-3">
      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {eyebrow}
      </p>
      <TextReveal
        as="h1"
        text={title}
        split="word"
        className="text-4xl font-semibold leading-none tracking-[-0.04em]"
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
      <div className="flex items-center gap-3" aria-hidden="true">
        <hr className="flex-1 border-border" />
        <span className="font-mono text-[9px] tracking-[0.1em] text-muted-foreground">
          {m.common_or()}
        </span>
        <hr className="flex-1 border-border" />
      </div>
    </>
  );
}
