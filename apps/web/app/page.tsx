import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Dexera",
  description: "Deterministic, provenance-aware market research and explainable context.",
};

export default function HomePage() {
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-5">
      <section className="surface-grid w-full max-w-xl overflow-hidden rounded-xl border bg-card p-6 shadow-xs sm:p-8">
        <div className="flex items-center gap-3">
          <Image
            src="/brand/dexera-logo.png"
            alt=""
            width={40}
            height={40}
            className="size-10 rounded-lg"
            priority
          />
          <div>
            <p className="font-semibold tracking-[-0.025em]">DEXERA</p>
            <p className="text-xs text-muted-foreground">Market intelligence</p>
          </div>
        </div>

        <Badge variant="accent" className="mt-10">
          Design resources
        </Badge>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">
          Dexera workspace
        </h1>
        <p className="mt-3 max-w-md text-sm leading-6 text-muted-foreground">
          The product workspace is under development. The UI system is available separately for
          reviewing components, data patterns, states, and interactions.
        </p>

        <Link href="/ui/" className={buttonVariants({ size: "lg", className: "mt-7" })}>
          Open UI system
          <ArrowRight aria-hidden="true" />
        </Link>
      </section>
    </main>
  );
}
