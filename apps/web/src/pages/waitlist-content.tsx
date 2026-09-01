import ArrowDown01Icon from "@hugeicons/core-free-icons/ArrowDown01Icon";
import { HugeiconsIcon } from "@hugeicons/react";

import { TextReveal } from "@/components/beui/text-reveal";
import { m } from "@/lib/i18n";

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

type Placement = "left" | "right" | "split";

export const WAITLIST_SECTION_GRID =
  "grid min-h-dvh grid-cols-1 items-start gap-x-10 gap-y-8 py-16 lg:grid-cols-12 lg:content-center";

export function WaitlistEyebrow({ label, alignRight }: { label: string; alignRight?: boolean }) {
  return (
    <div className={`mb-6 flex items-center gap-3 ${alignRight ? "lg:flex-row-reverse" : ""}`}>
      <span className="h-px w-11 bg-white" />
      <span className="font-mono text-[10px] tracking-[0.14em] sm:text-[11px]">{label}</span>
    </div>
  );
}

function WaitlistPanel({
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
          <WaitlistEyebrow label={label} />
          <TextReveal
            as="h2"
            text={heading}
            whileInView
            className="font-condensed text-[clamp(2.6rem,5.4vw,5rem)] font-extrabold uppercase leading-[0.88] tracking-[-0.015em]"
          />
        </div>
        <div className="max-w-[520px] lg:col-span-4 lg:col-start-9 lg:pt-[9vh]">{copy}</div>
      </>
    );
  }

  const alignRight = placement === "right";
  return (
    <div className={alignRight ? "lg:col-span-7 lg:col-start-6 lg:text-right" : "lg:col-span-7"}>
      <WaitlistEyebrow label={label} alignRight={alignRight} />
      <TextReveal
        as="h2"
        text={heading}
        whileInView
        className="font-condensed text-[clamp(2.6rem,5.4vw,5rem)] font-extrabold uppercase leading-[0.88] tracking-[-0.015em]"
      />
      <div className={`mt-6 max-w-[560px] ${alignRight ? "lg:ml-auto" : ""}`}>{copy}</div>
    </div>
  );
}

export function WaitlistContent() {
  return (
    <>
      <section className={`${WAITLIST_SECTION_GRID} min-h-[calc(100dvh-6rem)]`}>
        <div className="lg:col-span-7">
          <WaitlistEyebrow label={m.waitlist_eyebrow()} />
          <TextReveal
            as="h1"
            text={[m.waitlist_title_line_one(), m.waitlist_title_line_two()]}
            className="font-condensed text-[clamp(2.9rem,6.1vw,6rem)] font-extrabold uppercase leading-[0.86] tracking-[-0.015em]"
          />
          <div
            aria-hidden="true"
            className="mt-14 flex items-center gap-3 font-mono text-[10px] tracking-[0.14em] text-white/60"
          >
            <HugeiconsIcon icon={ArrowDown01Icon} className="size-4" />
            {m.waitlist_scroll_cue()}
          </div>
        </div>
        <div className="max-w-[520px] rounded-3xl border border-white/15 bg-black/20 p-6 backdrop-blur-xl lg:col-span-4 lg:col-start-9 lg:pt-6">
          <p className="text-[17px] leading-relaxed text-white/90 sm:text-[19px]">
            {m.waitlist_description()}
          </p>
        </div>
      </section>

      {SECTIONS.map((section) => (
        <section key={section.key} className={WAITLIST_SECTION_GRID}>
          <WaitlistPanel
            placement={section.placement}
            label={section.label()}
            heading={section.heading()}
            body={section.body()}
          />
        </section>
      ))}
    </>
  );
}
