import { Globe2 } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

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
          Secure access is reserved for authorized Dexera members.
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

export function DisabledGoogleButton() {
  return (
    <>
      <button
        type="button"
        disabled
        className="flex h-14 w-full cursor-not-allowed items-center justify-center gap-3 border border-[#d8d8d2] bg-white text-[14px] text-[#6d6d67] opacity-70"
      >
        <Globe2 className="size-4" />
        Google sign-in coming soon
      </button>
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-[#d8d8d2]" />
        <span className="font-mono text-[9px] tracking-[0.1em] text-[#6d6d67]">OR</span>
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
