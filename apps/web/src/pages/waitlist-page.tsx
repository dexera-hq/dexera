import { ArrowDown, ArrowUpRight } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { StatefulButton, type ButtonState } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { ScrollScrubVideo } from "@/components/scroll-scrub-video";
import { Turnstile } from "@/components/turnstile";
import { apiFetch } from "@/lib/api";
import { isValidEmail } from "@/lib/forms";

const SECTIONS = [
  {
    label: "RANKED MOVERS",
    heading: "Every move, ranked.",
    body: "Currencies ordered by how much they actually moved over the window you pick, not by how loudly they were mentioned.",
  },
  {
    label: "FRESHNESS",
    heading: "You can see how old it is.",
    body: "Every figure carries the moment it was observed. When an input goes stale it is marked stale and it leaves the ranking — it is never quietly presented as current.",
  },
  {
    label: "PROVENANCE",
    heading: "Nothing is invented.",
    body: "A number that cannot be traced back to an observation is not shown at all. No interpolation, no filler, no gaps papered over with zeros.",
  },
] as const;

export function WaitlistPage() {
  // The scrub track is taller than the viewport, so the browser offers its elastic overscroll at
  // both ends. Bouncing drags the pinned stage away from the edges and shows what sits behind it,
  // which reads as falling out of the page. Chaining is restored when the page unmounts.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = "none";
    return () => {
      root.style.overscrollBehaviorY = previous;
    };
  }, []);

  const [email, setEmail] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [state, setState] = useState<ButtonState>("idle");
  const [message, setMessage] = useState("");
  const [emailError, setEmailError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setEmailError("");
    setMessage("");
    if (!isValidEmail(email)) {
      setState("error");
      setEmailError("Enter a valid email address.");
      if (!turnstileToken) setMessage("Complete the security check.");
      return;
    }
    if (!turnstileToken) {
      setState("error");
      setMessage("Complete the security check.");
      return;
    }
    setState("loading");
    setMessage("");
    try {
      const result = await apiFetch<{ message: string }>("/waitlist", {
        method: "POST",
        body: JSON.stringify({ email, turnstileToken }),
      });
      setState("success");
      setMessage(result.message);
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Something went wrong.");
    }
  }

  return (
    // The extra height is the scrub track: it is what the video timeline is mapped onto, and the
    // stage below stays pinned to the viewport for its whole length.
    <main className="relative bg-black text-[#f5f5f2]">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0">
        <ScrollScrubVideo src="/media/dexera-seedance.mp4" className="absolute inset-0 size-full" />
        <div className="absolute inset-0 bg-black/55" />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(0,0,0,.35),transparent_72%)]" />
      </div>

      <div className="relative z-10 px-6 py-7 sm:px-10 lg:px-[6.1vw] lg:py-10">
        <nav className="flex items-center justify-between">
          <Link
            to="/"
            className="font-display text-[18px] font-semibold tracking-[0.16em] sm:text-[22px]"
          >
            DEXERA
          </Link>
          <div className="flex items-center gap-6">
            <a
              href="#join"
              className="font-mono text-[10px] tracking-[0.12em] text-white/80 transition-colors hover:text-white"
            >
              JOIN WAITLIST
            </a>
            <Link
              to="/sign-in"
              className="font-mono text-[10px] tracking-[0.12em] text-white/80 transition-colors hover:text-white"
            >
              MEMBER SIGN IN
            </Link>
          </div>
        </nav>

        <section className="flex min-h-[calc(100dvh-6rem)] max-w-[860px] flex-col justify-center py-16">
          <div className="mb-6 flex items-center gap-3">
            <span className="h-px w-11 bg-white" />
            <span className="font-mono text-[10px] tracking-[0.14em] sm:text-[11px]">
              GLOBAL MARKET INTELLIGENCE
            </span>
          </div>
          <h1 className="max-w-[850px] font-display text-[clamp(3.3rem,6vw,5.4rem)] leading-[0.94] tracking-[-0.055em]">
            Know what moves.
            <br />
            Before it moves.
          </h1>
          <p className="mt-6 max-w-[620px] text-[17px] leading-relaxed text-white/90 sm:text-[19px]">
            Find what’s trending across global financial markets.
          </p>
          <div
            aria-hidden="true"
            className="mt-14 flex items-center gap-3 font-mono text-[10px] tracking-[0.14em] text-white/60"
          >
            <ArrowDown className="size-4" />
            KEEP SCROLLING
          </div>
        </section>

        {SECTIONS.map((section) => (
          <section
            key={section.label}
            className="flex min-h-dvh max-w-[860px] flex-col justify-center py-16"
          >
            <div className="mb-6 flex items-center gap-3">
              <span className="h-px w-11 bg-white" />
              <span className="font-mono text-[10px] tracking-[0.14em] sm:text-[11px]">
                {section.label}
              </span>
            </div>
            <h2 className="font-display text-[clamp(2.4rem,4.6vw,4rem)] leading-[0.98] tracking-[-0.045em]">
              {section.heading}
            </h2>
            <p className="mt-6 max-w-[620px] text-[17px] leading-relaxed text-white/90 sm:text-[19px]">
              {section.body}
            </p>
          </section>
        ))}

        <section id="join" className="flex min-h-dvh max-w-[860px] flex-col justify-center py-16">
          <div className="mb-6 flex items-center gap-3">
            <span className="h-px w-11 bg-white" />
            <span className="font-mono text-[10px] tracking-[0.14em] sm:text-[11px]">
              EARLY ACCESS
            </span>
          </div>
          <h2 className="font-display text-[clamp(2.4rem,4.6vw,4rem)] leading-[0.98] tracking-[-0.045em]">
            Get in early.
          </h2>
          <p className="mt-6 max-w-[620px] text-[17px] leading-relaxed text-white/90 sm:text-[19px]">
            Dexera is opening to a first group of members.
          </p>
          <form onSubmit={submit} className="mt-6 max-w-[650px]" noValidate>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <Input
                aria-label="Work email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                onChange={(value) => {
                  setEmail(value);
                  setEmailError("");
                  if (state === "error") setState("idle");
                }}
                error={emailError}
                disabled={state === "loading" || state === "success"}
                className="min-w-0 flex-1 gap-0"
                classNames={{
                  field:
                    "h-[58px] rounded-none border-white/20 bg-black/40 ring-0 focus-within:border-white/60 focus-within:ring-0",
                  input:
                    "px-5 font-mono text-[13px] text-white caret-white placeholder:text-[#b8b8b2]",
                  errorMessage: "px-0 font-mono text-[11px] text-red-200",
                }}
              />
              <StatefulButton
                type="submit"
                state={state}
                loadingText="JOINING"
                successText="YOU’RE IN"
                errorText="TRY AGAIN"
                icon={<ArrowUpRight className="size-4" />}
                className="h-[58px] shrink-0 bg-[#f5f5f2] px-6 font-mono text-[11px] font-semibold tracking-[0.08em] text-black hover:bg-white sm:min-w-[190px]"
              >
                JOIN WAITLIST
              </StatefulButton>
            </div>
            <Turnstile
              onSuccess={(token) => {
                setTurnstileToken(token);
                setMessage("");
                if (state === "error") setState("idle");
              }}
              theme="dark"
            />
            <p
              role={state === "error" ? "alert" : "status"}
              aria-live="polite"
              className={`mt-3 min-h-5 font-mono text-[11px] ${state === "error" ? "text-red-200" : "text-white/75"}`}
            >
              {message}
            </p>
          </form>
        </section>
      </div>
    </main>
  );
}
