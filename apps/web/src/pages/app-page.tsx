import { ArrowRight, LogOut, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { Button } from "@/components/motion/button";
import { useAccess } from "@/lib/access-context";
import { authClient } from "@/lib/auth-client";
import { m } from "@/lib/i18n";

export function AppPage() {
  const navigate = useNavigate();
  const { user, refresh } = useAccess();

  async function signOut() {
    await authClient.signOut();
    await refresh();
    navigate("/", { replace: true });
  }

  return (
    <main className="min-h-dvh bg-[#f5f5f2] p-6 text-[#050505] sm:p-10">
      <nav className="flex items-center justify-between border-b border-[#d8d8d2] pb-6">
        <span className="font-display text-[20px] font-semibold tracking-[0.16em]">DEXERA</span>
        <div className="flex items-center gap-3">
          {user?.role === "admin" ? (
            <Link
              to="/admin/waitlist"
              className="flex items-center gap-2 text-[13px] font-semibold"
            >
              <ShieldCheck className="size-4" /> {m.app_admin()}
            </Link>
          ) : null}
          <Button variant="ghost" size="sm" onClick={signOut} className="rounded-none">
            <LogOut className="size-4" /> {m.common_sign_out()}
          </Button>
        </div>
      </nav>
      <section className="mx-auto flex min-h-[75dvh] max-w-5xl items-center">
        <div>
          <p className="font-mono text-[11px] tracking-[0.14em] text-[#6d6d67]">
            {m.app_eyebrow()}
          </p>
          <h1 className="mt-5 max-w-3xl font-display text-[clamp(3rem,7vw,6rem)] leading-[0.95] tracking-[-0.055em]">
            {m.app_title_line_one()}
            <br />
            {m.app_title_line_two()}
          </h1>
          <p className="mt-7 max-w-xl text-[18px] leading-relaxed text-[#6d6d67]">
            {m.app_welcome({ name: user?.name ?? "" })}
          </p>
          {user?.role === "admin" ? (
            <Link
              to="/admin/waitlist"
              className="mt-8 inline-flex items-center gap-3 bg-[#050505] px-6 py-4 text-[#f5f5f2]"
            >
              {m.app_review_waitlist()} <ArrowRight className="size-4" />
            </Link>
          ) : null}
        </div>
      </section>
    </main>
  );
}

export function AccessDeniedPage() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[#f5f5f2] p-6 text-center">
      <div className="max-w-lg">
        <p className="font-mono text-[11px] tracking-[0.14em] text-[#6d6d67]">
          {m.access_denied_eyebrow()}
        </p>
        <h1 className="mt-4 font-display text-5xl tracking-[-0.04em]">{m.access_denied_title()}</h1>
        <p className="mt-5 text-[#6d6d67]">{m.access_denied_description()}</p>
        <Link to="/sign-in" className="mt-8 inline-flex bg-[#050505] px-6 py-4 text-[#f5f5f2]">
          {m.access_denied_action()}
        </Link>
      </div>
    </main>
  );
}
