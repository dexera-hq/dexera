import { useEffect } from "react";
import { Link } from "react-router-dom";

import { ScrollScrubVideo } from "@/components/scroll-scrub-video";
import { Button } from "@/components/ui/button";
import { localizeHref, m } from "@/lib/i18n";

import { WaitlistContent } from "./waitlist-content";
import { WaitlistForm } from "./waitlist-form";

export function WaitlistPage() {
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = "none";
    return () => {
      root.style.overscrollBehaviorY = previous;
    };
  }, []);

  return (
    <main className="dark relative bg-black text-[#f5f5f2]">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0">
        <ScrollScrubVideo
          src="/media/dexera-seedance.mp4"
          compactSrc="/media/dexera-seedance-portrait.mp4"
          compactPoster="/media/dexera-seedance-portrait.jpg"
          poster="/media/dexera-seedance-still.jpg"
          still="/media/dexera-seedance-still.jpg"
          className="absolute inset-0 size-full"
        />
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
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="hidden font-mono text-[10px] tracking-[0.12em] sm:inline-flex"
            >
              <a href="#join">{m.waitlist_join()}</a>
            </Button>
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="font-mono text-[10px] tracking-[0.12em]"
            >
              <a href={localizeHref("/sign-in")}>{m.waitlist_member_sign_in()}</a>
            </Button>
          </div>
        </nav>

        <WaitlistContent />
        <WaitlistForm />
      </div>
    </main>
  );
}
