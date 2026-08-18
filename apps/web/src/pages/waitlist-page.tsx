import { ArrowDown, ArrowUpRight } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { StatefulButton, type ButtonState } from "@/components/motion/button";
import { Input } from "@/components/motion/input";
import { ScrollScrubVideo } from "@/components/scroll-scrub-video";
import { Turnstile } from "@/components/turnstile";
import { apiFetch } from "@/lib/api";
import { humanizeError } from "@/lib/errors";
import { isValidEmail } from "@/lib/forms";
import { getLocale, localizeHref, m } from "@/lib/i18n";

const SECTIONS = [
  {
    key: "movers",
    placement: "right",
    label: m.waitlist_movers_label,
    heading: m.waitlist_movers_heading,
    body: m.waitlist_movers_body,
  },
  {
    key: "freshness",
    placement: "left",
    label: m.waitlist_freshness_label,
    heading: m.waitlist_freshness_heading,
    body: m.waitlist_freshness_body,
  },
  {
    key: "provenance",
    placement: "split",
    label: m.waitlist_provenance_label,
    heading: m.waitlist_provenance_heading,
    body: m.waitlist_provenance_body,
  },
] as const;

/**
 * Where a section sits on the page.
 *
 * Applying one split to every section reads as alignment rather than composition — the eye stops
 * moving. Alternating anchors it left, then right, then across both.
 */
type Placement = "left" | "right" | "split";

const GRID =
  "grid min-h-dvh grid-cols-1 items-start gap-x-10 gap-y-8 py-16 lg:grid-cols-12 lg:content-center";

function Eyebrow({ label, alignRight }: { label: string; alignRight?: boolean }) {
  return (
    // Reversing the row moves the rule to the outside edge, so it still leads into the words.
    <div className={`mb-6 flex items-center gap-3 ${alignRight ? "lg:flex-row-reverse" : ""}`}>
      <span className="h-px w-11 bg-white" />
      <span className="font-mono text-[10px] tracking-[0.14em] sm:text-[11px]">{label}</span>
    </div>
  );
}

function Panel({
  placement,
  label,
  heading,
  body,
}: {
  placement: Placement;
  label: string;
  heading: string;
  body: string;
}) {
  const copy = <p className="text-[17px] leading-relaxed text-white/90 sm:text-[19px]">{body}</p>;

  if (placement === "split") {
    return (
      <>
        <div className="lg:col-span-7">
          <Eyebrow label={label} />
          <h2 className="font-condensed text-[clamp(2.6rem,5.4vw,5rem)] font-extrabold uppercase leading-[0.88] tracking-[-0.015em]">
            {heading}
          </h2>
        </div>
        <div className="max-w-[520px] lg:col-span-4 lg:col-start-9 lg:pt-[9vh]">{copy}</div>
      </>
    );
  }

  const alignRight = placement === "right";
  return (
    <div className={alignRight ? "lg:col-span-7 lg:col-start-6 lg:text-right" : "lg:col-span-7"}>
      <Eyebrow label={label} alignRight={alignRight} />
      <h2 className="font-condensed text-[clamp(2.6rem,5.4vw,5rem)] font-extrabold uppercase leading-[0.88] tracking-[-0.015em]">
        {heading}
      </h2>
      <div className={`mt-6 max-w-[560px] ${alignRight ? "lg:ml-auto" : ""}`}>{copy}</div>
    </div>
  );
}

export function WaitlistPage() {
  // The scrub track is taller than the viewport, so the browser offers its elastic overscroll at
  // both ends. Bouncing drags the pinned backdrop away from the edge and shows what sits behind
  // it, which reads as falling out of the page. Chaining is restored when the page unmounts.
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
      setEmailError(m.error_invalid_email());
      if (!turnstileToken) setMessage(m.error_security_required());
      return;
    }
    if (!turnstileToken) {
      setState("error");
      setMessage(m.error_security_required());
      return;
    }
    setState("loading");
    setMessage("");
    try {
      await apiFetch<{ message: string }>("/waitlist", {
        method: "POST",
        body: JSON.stringify({ email, turnstileToken, locale: getLocale() }),
      });
      setState("success");
      setMessage(m.waitlist_success());
    } catch (error) {
      setState("error");
      setMessage(humanizeError(error));
    }
  }

  return (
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
              {m.waitlist_join()}
            </a>
            <a
              href={localizeHref("/sign-in")}
              className="font-mono text-[10px] tracking-[0.12em] text-white/80 transition-colors hover:text-white"
            >
              {m.waitlist_member_sign_in()}
            </a>
          </div>
        </nav>

        <section className={`${GRID} min-h-[calc(100dvh-6rem)]`}>
          <div className="lg:col-span-7">
            <Eyebrow label={m.waitlist_eyebrow()} />
            <h1 className="font-condensed text-[clamp(2.9rem,6.1vw,6rem)] font-extrabold uppercase leading-[0.86] tracking-[-0.015em]">
              {m.waitlist_title_line_one()}
              <br />
              {m.waitlist_title_line_two()}
            </h1>
            <div
              aria-hidden="true"
              className="mt-14 flex items-center gap-3 font-mono text-[10px] tracking-[0.14em] text-white/60"
            >
              <ArrowDown className="size-4" />
              {m.waitlist_scroll_cue()}
            </div>
          </div>
          <p className="max-w-[520px] text-[17px] leading-relaxed text-white/90 sm:text-[19px] lg:col-span-4 lg:col-start-9 lg:pt-[9vh]">
            {m.waitlist_description()}
          </p>
        </section>

        {SECTIONS.map((section) => (
          <section key={section.key} className={GRID}>
            <Panel
              placement={section.placement}
              label={section.label()}
              heading={section.heading()}
              body={section.body()}
            />
          </section>
        ))}

        <section id="join" className={GRID}>
          <div className="lg:col-span-7">
            <Eyebrow label={m.waitlist_early_access_label()} />
            <h2 className="font-condensed text-[clamp(2.6rem,5.4vw,5rem)] font-extrabold uppercase leading-[0.88] tracking-[-0.015em]">
              {m.waitlist_closing_heading()}
            </h2>
            <p className="mt-6 max-w-[560px] text-[17px] leading-relaxed text-white/90 sm:text-[19px]">
              {m.waitlist_closing_body()}
            </p>
            <form onSubmit={submit} className="mt-6 max-w-[650px]" noValidate>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <Input
                  aria-label={m.waitlist_email_label()}
                  type="email"
                  autoComplete="email"
                  placeholder={m.waitlist_email_placeholder()}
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
                  loadingText={m.waitlist_joining()}
                  successText={m.waitlist_joined()}
                  errorText={m.waitlist_try_again()}
                  icon={<ArrowUpRight className="size-4" />}
                  className="h-[58px] shrink-0 bg-[#f5f5f2] px-6 font-mono text-[11px] font-semibold tracking-[0.08em] text-black hover:bg-white sm:min-w-[190px]"
                >
                  {m.waitlist_join()}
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
          </div>
        </section>
      </div>
    </main>
  );
}
